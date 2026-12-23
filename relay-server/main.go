// dsh-relay is a small, memory-only WebSocket rendezvous server.
// It authenticates a room, pairs one host with multiple clients, and forwards
// opaque frames. It never stores or decodes MCP business payloads.
package main

import (
	"crypto/sha256"
	"crypto/subtle"
	"encoding/json"
	"flag"
	"io"
	"log"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/gorilla/websocket"
)

const (
	defaultMaxFrame = 4 << 20
	pingInterval    = 25 * time.Second
	peerTimeout     = 70 * time.Second
	roomIdle        = 10 * time.Minute
)

type handshake struct {
	RoomID string `json:"roomId"`
	Role   string `json:"role"`
	Token  string `json:"token"`
}

type httpEnvelope struct {
	Type    string              `json:"type"`
	ID      string              `json:"id"`
	Method  string              `json:"method,omitempty"`
	Path    string              `json:"path,omitempty"`
	Headers map[string]string   `json:"headers,omitempty"`
	Body    []byte              `json:"body,omitempty"`
	Status  int                 `json:"status,omitempty"`
}

type peer struct {
	conn *websocket.Conn
	room *room
	role string
	mu   sync.Mutex
}

type room struct {
	id        string
	secret    [32]byte
	host      *peer
	clients   map[*peer]struct{}
	last      time.Time
	pending   map[string]chan httpEnvelope
	mu        sync.RWMutex
}

type roomTable struct {
	mu         sync.Mutex
	rooms      map[string]*room
	maxRooms   int
	maxClients int
}

type authLimiter struct {
	mu      sync.Mutex
	failed  map[string]*authFailure
}

type authFailure struct {
	count int
	until time.Time
}

var upgrader = websocket.Upgrader{
	ReadBufferSize:  4096,
	WriteBufferSize: 4096,
	CheckOrigin:     func(*http.Request) bool { return true },
}

func hashToken(value string) [32]byte { return sha256.Sum256([]byte(value)) }

func (l *authLimiter) allowed(ip string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	entry := l.failed[ip]
	return entry == nil || time.Now().After(entry.until)
}

func (l *authLimiter) failure(ip string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	entry := l.failed[ip]
	if entry == nil {
		entry = &authFailure{}
		l.failed[ip] = entry
	}
	entry.count++
	if entry.count >= 5 {
		entry.count = 0
		entry.until = time.Now().Add(10 * time.Minute)
	}
}

func (t *roomTable) join(h handshake) (*peer, error) {
	if len(h.RoomID) == 0 || len(h.RoomID) > 128 || len(h.Token) < 32 {
		return nil, errUnauthorized
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	r := t.rooms[h.RoomID]
	if r == nil {
		if len(t.rooms) >= t.maxRooms {
			return nil, errCapacity
		}
		r = &room{id: h.RoomID, secret: hashToken(h.Token), clients: make(map[*peer]struct{}), pending: make(map[string]chan httpEnvelope), last: time.Now()}
		t.rooms[h.RoomID] = r
	} else {
		actual := hashToken(h.Token)
		if subtle.ConstantTimeCompare(actual[:], r.secret[:]) != 1 {
			return nil, errUnauthorized
		}
	}
	p := &peer{room: r, role: h.Role}
	r.mu.Lock()
	defer r.mu.Unlock()
	if h.Role == "host" {
		if r.host != nil {
			return nil, errConflict
		}
		r.host = p
	} else if h.Role == "client" {
		if len(r.clients) >= t.maxClients {
			return nil, errCapacity
		}
		r.clients[p] = struct{}{}
	} else {
		return nil, errUnauthorized
	}
	r.last = time.Now()
	return p, nil
}

func (t *roomTable) leave(p *peer) {
	r := p.room
	r.mu.Lock()
	if p.role == "host" && r.host == p {
		r.host = nil
	}
	delete(r.clients, p)
	r.last = time.Now()
	empty := r.host == nil && len(r.clients) == 0
	r.mu.Unlock()
	if empty {
		t.mu.Lock()
		if current := t.rooms[r.id]; current == r {
			delete(t.rooms, r.id)
		}
		t.mu.Unlock()
	}
}

func (t *roomTable) sweep() {
	now := time.Now()
	t.mu.Lock()
	for id, r := range t.rooms {
		r.mu.RLock()
		empty := r.host == nil && len(r.clients) == 0
		old := now.Sub(r.last) > roomIdle
		r.mu.RUnlock()
		if empty && old {
			delete(t.rooms, id)
		}
	}
	t.mu.Unlock()
}

func (r *room) sendToHost(data []byte) {
	r.mu.RLock()
	host := r.host
	r.mu.RUnlock()
	if host != nil {
		host.write(data)
	}
}

func (r *room) sendToClients(data []byte, except *peer) {
	r.mu.RLock()
	clients := make([]*peer, 0, len(r.clients))
	for p := range r.clients {
		if p != except {
			clients = append(clients, p)
		}
	}
	r.mu.RUnlock()
	for _, p := range clients {
		p.write(data)
	}
}

func (r *room) httpRequest(request httpEnvelope) (httpEnvelope, bool) {
	r.mu.RLock()
	host := r.host
	r.mu.RUnlock()
	if host == nil {
		return httpEnvelope{}, false
	}
	result := make(chan httpEnvelope, 1)
	r.mu.Lock()
	r.pending[request.ID] = result
	r.mu.Unlock()
	defer func() {
		r.mu.Lock()
		delete(r.pending, request.ID)
		r.mu.Unlock()
	}()
	encoded, err := json.Marshal(request)
	if err != nil {
		return httpEnvelope{}, false
	}
	host.write(encoded)
	select {
	case response := <-result:
		return response, true
	case <-time.After(120 * time.Second):
		return httpEnvelope{}, false
	}
}

func (p *peer) write(data []byte) {
	p.mu.Lock()
	defer p.mu.Unlock()
	_ = p.conn.WriteMessage(websocket.BinaryMessage, data)
}

func (p *peer) run(maxFrame int) {
	defer func() {
		p.room.last = time.Now()
		p.roomTable().leave(p)
		_ = p.conn.Close()
	}()
	p.conn.SetReadLimit(int64(maxFrame))
	_ = p.conn.SetReadDeadline(time.Now().Add(peerTimeout))
	p.conn.SetPongHandler(func(string) error {
		return p.conn.SetReadDeadline(time.Now().Add(peerTimeout))
	})
	for {
		kind, data, err := p.conn.ReadMessage()
		if err != nil {
			return
		}
		if kind != websocket.BinaryMessage && kind != websocket.TextMessage {
			continue
		}
		p.room.mu.Lock()
		p.room.last = time.Now()
		p.room.mu.Unlock()
		if p.role == "host" {
			var envelope httpEnvelope
			if json.Unmarshal(data, &envelope) == nil && envelope.Type == "http-response" {
				p.room.mu.RLock()
				pending := p.room.pending[envelope.ID]
				p.room.mu.RUnlock()
				if pending != nil {
					pending <- envelope
				}
				continue
			}
			p.room.sendToClients(data, nil)
		} else {
			p.room.sendToHost(data)
		}
	}
}

// roomTable is attached indirectly to a room to keep peer objects small.
// The server installs this callback before accepting connections.
var tables sync.Map

func (p *peer) roomTable() *roomTable {
	value, _ := tables.Load(p.room)
	return value.(*roomTable)
}

var (
	errUnauthorized = &relayError{"unauthorized"}
	errCapacity     = &relayError{"capacity"}
	errConflict     = &relayError{"host already connected"}
)

type relayError struct{ message string }

func (e *relayError) Error() string { return e.message }

func clientIP(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

func serveWS(table *roomTable, limiter *authLimiter, maxFrame int, w http.ResponseWriter, req *http.Request) {
	ip := clientIP(req)
	if !limiter.allowed(ip) {
		http.Error(w, "too many authentication failures", http.StatusTooManyRequests)
		return
	}
	conn, err := upgrader.Upgrade(w, req, nil)
	if err != nil {
		return
	}
	_ = conn.SetReadDeadline(time.Now().Add(10 * time.Second))
	_, data, err := conn.ReadMessage()
	if err != nil {
		_ = conn.Close()
		return
	}
	var h handshake
	if json.Unmarshal(data, &h) != nil {
		limiter.failure(ip)
		_ = conn.Close()
		return
	}
	p, err := table.join(h)
	if err != nil {
		limiter.failure(ip)
		_ = conn.WriteJSON(map[string]string{"error": err.Error()})
		_ = conn.Close()
		return
	}
	p.conn = conn
	tables.Store(p.room, table)
	_ = conn.SetReadDeadline(time.Now().Add(peerTimeout))
	_ = conn.WriteJSON(map[string]string{"ok": "connected"})
	go func() {
		ticker := time.NewTicker(pingInterval)
		defer ticker.Stop()
		for range ticker.C {
			p.mu.Lock()
			if err := conn.WriteControl(websocket.PingMessage, nil, time.Now().Add(5*time.Second)); err != nil {
				p.mu.Unlock()
				return
			}
			p.mu.Unlock()
		}
	}()
	p.run(maxFrame)
}

func serveHTTP(table *roomTable, limiter *authLimiter, w http.ResponseWriter, req *http.Request) {
	if req.Method != http.MethodPost && req.Method != http.MethodGet && req.Method != http.MethodDelete {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	ip := clientIP(req)
	if !limiter.allowed(ip) {
		http.Error(w, "too many authentication failures", http.StatusTooManyRequests)
		return
	}
	roomID := req.URL.Query().Get("room")
	value := req.Header.Get("Authorization")
	if roomID == "" || !strings.HasPrefix(value, "Bearer ") {
		limiter.failure(ip)
		http.Error(w, "unauthorized", http.StatusUnauthorized)
		return
	}
	table.mu.Lock()
	r := table.rooms[roomID]
	table.mu.Unlock()
	if r == nil {
		limiter.failure(ip)
		http.Error(w, "unknown room", http.StatusUnauthorized)
		return
	}
	actual := hashToken(strings.TrimPrefix(value, "Bearer "))
	if subtle.ConstantTimeCompare(actual[:], r.secret[:]) != 1 {
		limiter.failure(ip)
		http.Error(w, "unauthorized", http.StatusUnauthorized)
		return
	}
	body := make([]byte, 0, max(0, req.ContentLength))
	if req.Body != nil {
		var err error
		body, err = io.ReadAll(io.LimitReader(req.Body, 4<<20))
		if err != nil { http.Error(w, "cannot read request", http.StatusBadRequest); return }
	}
	id := randomID()
	request := httpEnvelope{Type: "http-request", ID: id, Method: req.Method, Path: req.URL.RequestURI(), Headers: map[string]string{"content-type": req.Header.Get("Content-Type"), "accept": req.Header.Get("Accept")}, Body: body}
	response, ok := r.httpRequest(request)
	if !ok {
		http.Error(w, "host unavailable", http.StatusGatewayTimeout)
		return
	}
	for key, value := range response.Headers {
		if value != "" {
			w.Header().Set(key, value)
		}
	}
	status := response.Status
	if status == 0 {
		status = http.StatusBadGateway
	}
	w.WriteHeader(status)
	_, _ = w.Write(response.Body)
}

func randomID() string {
	return time.Now().UTC().Format("20060102150405.000000000")
}

func main() {
	listen := flag.String("listen", ":8443", "listen address")
	cert := flag.String("tls-cert", "", "TLS certificate path")
	key := flag.String("tls-key", "", "TLS private key path")
	maxFrame := flag.Int("max-frame", defaultMaxFrame, "maximum frame size in bytes")
	maxRooms := flag.Int("max-rooms", 256, "maximum rooms held in memory")
	maxClients := flag.Int("max-clients", 8, "maximum clients per room")
	flag.Parse()
	if *maxFrame < 1024 || *maxRooms < 1 || *maxClients < 1 {
		log.Fatal("invalid limits")
	}
	table := &roomTable{rooms: make(map[string]*room), maxRooms: *maxRooms, maxClients: *maxClients}
	limiter := &authLimiter{failed: make(map[string]*authFailure)}
	server := &http.Server{Addr: *listen, Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/healthz":
			w.WriteHeader(http.StatusNoContent)
		case "/ws":
			serveWS(table, limiter, *maxFrame, w, r)
		case "/mcp":
			serveHTTP(table, limiter, w, r)
		default:
			http.NotFound(w, r)
		}
	})}
	go func() {
		ticker := time.NewTicker(time.Minute)
		defer ticker.Stop()
		for range ticker.C {
			table.sweep()
		}
	}()
	log.Printf("dsh-relay listening on %s", *listen)
	var err error
	if *cert != "" || *key != "" {
		if *cert == "" || *key == "" {
			log.Fatal("both --tls-cert and --tls-key are required")
		}
		err = server.ListenAndServeTLS(*cert, *key)
	} else {
		err = server.ListenAndServe()
	}
	if err != nil && err != http.ErrServerClosed {
		log.Fatal(err)
	}
}
