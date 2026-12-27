# DSH Web Gateway

Open the workspace and sessions of a running DeepSeek Harness Desktop or Web host from another browser through a local listener or Cloudflare Tunnel.

## Quick Start

Tested on DSH `0.4.0-rc.1`; the package also passes DSH’s version check for newer `0.4.0` builds, which have not been runtime-tested.

```bash
dsh plugin --profile <profile> add dsh-web-gateway@2026.12.27
```

Restart DSH in that profile, open **Plugins → dsh-web-gateway → Settings**, set a Basic Auth password, and open `http://127.0.0.1:18430` in your browser.

> [!WARNING]
> Both gateway entries grant full DSH owner access, so keep Basic Auth on and use HTTPS or a trusted network because the local listener serves plain HTTP.

## Features

- **Local access:** Bind a specific IP address and port without changing the host’s native sign-in.
- **Temporary tunnel:** Use a Cloudflare-generated address without configuring your own hostname.
- **Fixed hostname:** Connect a Cloudflare Tunnel and verify that the public route reaches this gateway without sending sign-in credentials.
- **Remote workspace selection:** Browse and create directories on the host from either gateway entry while Desktop keeps its native folder picker.
- **Access controls:** Share one Basic Auth policy across both entries, copy or scan active addresses, and stop both entries with the DSH plugin switch.

## Configuration

| Option | Default | Purpose |
| --- | --- | --- |
| Local listener | `127.0.0.1:18430` | Serves the direct gateway entry; wildcard bind addresses are rejected. |
| Basic Auth | On; username `admin`, password unset | Keeps both entries unavailable to visitors until a password is configured. |
| Cloudflare Tunnel | Off; temporary address mode | Offers a temporary Cloudflare URL or a fixed hostname you configure. |
| Fixed-hostname origin | `http://127.0.0.1:18431` | Receives tunnel traffic on the machine running the connector. |

For a fixed hostname, select **Fixed hostname**, copy the displayed origin, and add a **Published application** route in Cloudflare with service type **HTTP** and that origin. Enter the same hostname in the plugin, paste the tunnel token or install command, then turn on the tunnel. The token does not configure DNS or the route. **Connector connected** only indicates registration with Cloudflare; **Verify public route** checks reachability from the current browser, not sign-in, and may be blocked by Cloudflare Access.

If an older profile still has `web-gateway.config.enabled: false`, remove that override from the profile’s `cordis.patch.yml` before using the plugin switch to manage both entries.

## Documentation

- [Design contract](design.md) — Behavior, security boundaries, and acceptance checks.
- [Cloudflare Tunnel setup](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/get-started/create-remote-tunnel/) — Configure a published application route and retrieve the connector token.
- [Native DSH reverse-proxy deployment](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/guide/public-deployments.md) — Use an existing reverse proxy with DSH’s own sign-in instead of the plugin gateway.

## License

Released under the [MIT License](LICENSE).
