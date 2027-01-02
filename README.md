# DSH Web Gateway

Expose a DeepSeek Harness host (Desktop or Web) to browsers over a local listener or Cloudflare Tunnel while reusing the existing workspace and sessions.

## Quick Start

Requires DeepSeek Harness `>=0.4.0-rc.1 <0.5.0-0` and Node.js `>=24.9.0`.

```bash
dsh plugin add dsh-web-gateway
```

> [!IMPORTANT]
> HTTP Basic Auth is enabled by default and rejects all requests until a password is set in the plugin settings page.

## Features

- **Local Web Entry**: Listens on `127.0.0.1:18430` by default and supports binding to a specific LAN IPv4/IPv6 address while rejecting wildcard binds.
- **Cloudflare Tunnel**: Supports both temporary Quick Tunnels and fixed-hostname Token Tunnels, with managed `cloudflared` install/uninstall and public route verification.
- **Basic Auth & Identity Isolation**: Verifies credentials by reference, strips external identity headers before bridging with an isolated owner peer, and supports streaming responses and WebSockets.
- **Remote Directory Browser**: Provides host directory listing and folder creation in remote browsers without altering the native Desktop directory picker.
- **Plugin Settings Panel**: Manages entry toggles, password/token credentials, live status polling, and QR codes directly inside the DSH plugin details page.

## Configuration

| Option | Default | Purpose |
| --- | --- | --- |
| `exposure.enabled` | `true` | Enables or disables the local HTTP listener. |
| `exposure.host` | `127.0.0.1` | Specific IPv4 or IPv6 address to bind; wildcard addresses are rejected. |
| `exposure.port` | `18430` | Port for the local HTTP listener (`1`–`65535`). |
| `auth.enabled` | `true` | Enables or disables HTTP Basic Auth on gateway entries. |
| `auth.username` | `admin` | Basic Auth username (non-empty, cannot contain `:`). |
| `auth.passwordRef` | `DSH_WEB_GATEWAY_PASSWORD` | DSH credential reference name used to resolve the Basic Auth password. |
| `tunnel.enabled` | `false` | Enables or disables the Cloudflare Tunnel entry. |
| `tunnel.mode` | `quick` | Tunnel mode: `quick` for a temporary URL or `token` for a fixed hostname (`tunnel.publicHostname` and `tunnel.tokenRef`). |

## Documentation

- [Design Contract](design.md) — Verifiable system goals, boundaries, acceptance criteria, and entrypoints.

## License

Released under the [MIT License](LICENSE).
