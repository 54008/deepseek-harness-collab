# dsh-relay

`dsh-relay` is the optional WAN rendezvous service for DeepSeek Harness collaboration. Both sides open an outbound WebSocket connection to `/ws`. The relay keeps room membership and forwards opaque frames in memory.

## Build

```sh
GOMEMLIMIT=64MiB GOGC=50 CGO_ENABLED=0 GOOS=linux GOARCH=amd64 \
  go build -trimpath -ldflags='-s -w' -o dsh-relay .
```

## Protocol

The first frame is a small JSON handshake.

```json
{"roomId":"project-a","role":"host","token":"at-least-32-random-characters"}
```

Use `role: "host"` for B and `role: "client"` for A. A room accepts one host and several clients. Client frames go to the host. Host frames go to all clients. The relay does not persist or inspect later frames.

Use a high entropy token in WAN mode. A six digit LAN room code is not accepted by the relay.

## Run

```sh
GOMEMLIMIT=64MiB GOGC=50 ./dsh-relay -listen 127.0.0.1:8443
```

Put Caddy or Nginx in front of it for WSS. Direct TLS is also available with `-tls-cert` and `-tls-key`.

The server limits frame size to 4 MiB, rejects repeated authentication failures, expires idle rooms, and keeps all room state in memory.
