# Security

The LAN room uses plain HTTP and a shared Bearer room code. Use it only on a trusted private network. Do not expose port `39875` to the public internet.

The default `workspace-write` mode follows the native Harness Windows ACL sandbox. Reads and network access can reach beyond the project directory. A room owner at B handles temporary approval prompts.

The room stores session and task data under `~/.dsh-collab`. Remove that directory when the local history should be deleted.
