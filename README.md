# tfe-env

A [`wp-env`](https://github.com/WordPress/gutenberg/tree/trunk/packages/env)-inspired CLI for spinning up a local Terraform Enterprise (FDO) environment using Docker.

## Prerequisites

- [Docker](https://docs.docker.com/get-docker/), installed and running
- A Terraform Enterprise license key
- Access to the Terraform Enterprise container image you want to run (for example, `images.releases.hashicorp.com/hashicorp/terraform-enterprise:<tag>`)

## Installation

### Option 1: Download a release binary (recommended)

Pre-built binaries for macOS and Linux are attached to each [GitHub release](https://github.com/npezzotti/tfe-env/releases/latest).

Download the binary for your platform:

| Platform | Architecture  | Asset                    |
| -------- | ------------- | ------------------------ |
| macOS    | Apple Silicon | `tfe-env-darwin-arm64` |
| macOS    | Intel         | `tfe-env-darwin-amd64` |
| Linux    | x86_64        | `tfe-env-linux-amd64`  |
| Linux    | ARM64         | `tfe-env-linux-arm64`  |

#### macOS / Linux

```sh
# Replace the asset name with the one for your platform.
curl -L -o tfe-env https://github.com/npezzotti/tfe-env/releases/latest/download/tfe-env-darwin-arm64
chmod +x tfe-env
sudo mv tfe-env /usr/local/bin/tfe-env
```

Each release also includes `checksums.txt` with SHA-256 hashes of every binary.

On macOS, if Gatekeeper blocks the binary, clear the quarantine attribute:

```sh
xattr -d com.apple.quarantine /usr/local/bin/tfe-env
```

### Option 2: Build from source

Requires [Node.js](https://nodejs.org/) 22.12 or later.

```sh
git clone https://github.com/npezzotti/tfe-env.git
cd tfe-env
npm ci
npm run build
npm link
```

`npm link` makes the `tfe-env` command available globally. To run without linking, use `node bin/tfe-env.js <command>`.

### Verify the installation

```sh
tfe-env --version
```

## Quick start

```sh
# 1. Create the configuration file (prompts for image, hostname, and license key)
tfe-env init

# 2. Pull images, generate certificates, and start Terraform Enterprise
tfe-env start

# 3. Check container and application health
tfe-env status
```

When you are finished:

```sh
tfe-env stop      # stop the containers (volumes are preserved)
tfe-env destroy   # remove the container, volumes, data, and certificates
```

## Running locally

Terraform Enterprise must be reachable at the same `hostname` you configure, and that hostname has to resolve to something other clients can reach (the Terraform CLI, HCP Terraform agents, VCS webhooks, and the run containers TFE starts). On a laptop this usually means putting a tunnel in front of tfe-env. [ngrok](https://ngrok.com/) works well for this.

How it fits together:

```
Browser / Terraform CLI  ──https──▶  ngrok edge (valid public cert)
                                           │
                                     ngrok agent (your machine)
                                           │ https
                                           ▼
                                  localhost:443  (tfe-env container, self-signed cert)
```

tfe-env publishes the container's HTTPS port on port `443` (and HTTP on port `80`) of your machine, so both ports must be free before you start. ngrok terminates the public TLS connection with its own certificate and forwards traffic to `https://localhost:443`. By default the ngrok agent does not verify the upstream certificate, so tfe-env's self-signed certificate works without extra flags.

### 1. Install and authenticate ngrok

Follow the [ngrok setup guide](https://ngrok.com/docs/getting-started/) to install the agent, then add your authtoken:

```sh
ngrok config add-authtoken <your-authtoken>
```

### 2. Reserve a stable domain

The ngrok domain becomes the Terraform Enterprise hostname, so it must not change between runs. In the [ngrok dashboard](https://dashboard.ngrok.com/domains), create a static domain, for example `my-tfe.ngrok-free.app`.

### 3. Configure tfe-env with the ngrok domain

Use the domain (without `https://`) as the hostname when prompted:

```sh
tfe-env init
# Enter image: <terraform-enterprise image>
# Enter hostname: my-tfe.ngrok-free.app
# Enter license: <license key>
```

If you already initialized tfe-env, either run `tfe-env init --reconfigure` or set the `TFE_ENV_HOSTNAME` environment variable.

Leave the `acme` setting disabled (the default). Let's Encrypt cannot issue certificates for an ngrok domain, and it isn't needed because ngrok presents the public certificate.

### 4. Start tfe-env, then the tunnel

```sh
tfe-env start
```

In a second terminal, start the tunnel:

```sh
ngrok http --url=my-tfe.ngrok-free.app https://localhost:443
```

### 5. Create the admin user

`tfe-env start` prints the dashboard URL and the initial admin creation (IACT) URL. Because the hostname is your ngrok domain, both URLs are reachable from anywhere:

```
 Dashboard     : https://my-tfe.ngrok-free.app
 IACT endpoint : https://my-tfe.ngrok-free.app/admin/account/new?token=<token>
```

Open the IACT URL to create the first admin account. If you need the URLs again, run `tfe-env start` while the environment is running. It prints them without restarting anything. The token is also stored as `iactToken` in your config file.

### Notes

- **Start order:** start tfe-env first, then ngrok. If ngrok is up before TFE is healthy, requests return a gateway error until startup finishes (this can take a few minutes).
- **Keep the tunnel running:** if ngrok stops, the environment is unreachable at its hostname, including for run containers and agents that call back to TFE.
- **Changing the hostname:** tfe-env regenerates its certificates when the hostname changes, so run `tfe-env start` again after updating it.
- **Security:** the tunnel exposes your TFE instance to the public internet. Use a strong admin password, do not share the IACT URL, and stop the tunnel when you are not using the environment. You can also restrict access with ngrok [Traffic Policy](https://ngrok.com/docs/traffic-policy/) (for example, IP restrictions or OAuth).
- **Free-tier interstitial:** ngrok may show a browser warning page on free plans. It does not affect non-browser clients such as the Terraform CLI.

### Alternatives to ngrok

Any tunnel or reverse proxy works if it meets these requirements:

- It provides a stable public DNS name that you use as the tfe-env `hostname`.
- It serves a publicly trusted certificate for that name.
- It forwards HTTPS traffic to `https://localhost:443` and tolerates the self-signed upstream certificate.

[Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/) and [Tailscale Funnel](https://tailscale.com/kb/1223/funnel) are common choices. Refer to their documentation for the equivalent upstream-TLS settings.

## Deploying remotely

[Running locally](#running-locally) puts a tunnel in front of your laptop. To run a long-lived environment instead, the [`terraform/`](terraform) directory provisions an AWS VPS with a public IP and a DNS name. tfe-env then gets a publicly trusted [Let&#39;s Encrypt](https://letsencrypt.org/) certificate for that name, so no tunnel is needed.

```mermaid
flowchart LR
  user["Browser / Terraform CLI"] -->|"HTTPS 443"| sg
  subgraph AWS
    r53[("Route 53 zone")]
    sg["Elastic IP + security group"] --> vm["EC2: tfe-env + Docker + TFE"]
    vm -. "instance role: TXT _acme-challenge" .-> r53
  end
  vm -. "ACME API" .-> le["Let's Encrypt"]
  le -. "checks TXT record" .-> r53
```

### Requirements

| Requirement                                                                | Details                                                                                                                                                                                                                                                                                               |
| -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Terraform](https://developer.hashicorp.com/terraform/install) 1.5 or later | Runs on your machine.                                                                                                                                                                                                                                                                                 |
| AWS credentials                                                            | Any [standard method](https://docs.aws.amazon.com/cli/latest/userguide/cli-chap-authentication.html) (`AWS_PROFILE`, SSO, environment variables). They need permission to create EC2, Elastic IP, security group, IAM role/policy/instance profile, Route 53 record, and CloudWatch alarm resources. |
| VPC and public subnet                                                      | Existing IDs. The subnet needs a route to an internet gateway.                                                                                                                                                                                                                                        |
| EC2 key pair                                                               | Existing key pair in the same region. You need its private key to SSH in.                                                                                                                                                                                                                             |
| Public Route 53 hosted zone                                                | A domain you own, with its registrar's name servers pointing at the zone. Let's Encrypt resolves records from the public internet.                                                                                                                                                                    |
| Access to the AMI                                                          | `terraform/data.tf` looks up the latest `hc-base-ubuntu-2404-*` image from AWS account `888995627335` (HashiCorp). If your account cannot use it, change the filter in `data.tf` to an Ubuntu 24.04 x86_64 AMI.                                                                               |
| Your public IP                                                             | Used to restrict SSH. Run `curl -s https://checkip.amazonaws.com`.                                                                                                                                                                                                                                  |
| An email address                                                           | Registered with Let's Encrypt for expiry notices. No account needs to exist beforehand, because tfe-env creates one on first use.                                                                                                                                                                     |
| TFE image and license                                                      | Same as the local setup.                                                                                                                                                                                                                                                                              |

### 1. Provision the VPS

```sh
cd terraform
cp terraform.tfvars.example terraform.tfvars
```

Edit `terraform.tfvars`:

```hcl
vpc_id            = "vpc-0123456789abcdef0"
subnet_id         = "subnet-0123456789abcdef0"
ssh_allowed_cidrs = ["203.0.113.10/32"] # your public IP
key_name          = "my-key-pair"
route53_zone_name = "example.com"
# Optional: region (default us-east-1) and instance_type (default m5.xlarge)
```

Then apply:

```sh
terraform init
terraform plan
terraform apply
```

This creates:

| Resource                                          | Purpose                                                                                                                |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| EC2 instance (Ubuntu 24.04, 50 GB encrypted disk) | Runs Docker and tfe-env. First boot installs Docker and Node.js through `scripts/user_data.sh`.                      |
| Elastic IP                                        | Stable public address that survives stop/start.                                                                        |
| Route 53 `A` record `tfe-env.<zone>`          | Points at the Elastic IP. This is your TFE hostname.                                                                   |
| Security group                                    | Inbound `443` and `80` from anywhere, and `22` only from `ssh_allowed_cidrs`. All outbound traffic is allowed. |
| IAM role and instance profile                     | Lets the instance create and delete `TXT` records named `_acme-challenge.*` in your zone, and nothing else.        |
| CloudWatch alarm                                  | Stops the instance after one hour below 5% CPU. See [Operating notes](#operating-notes).                                |

Useful outputs: `terraform output fqdn`, `eip`, `instance_id`, and `ssh_command`.

### 2. Install tfe-env on the VPS

Connect with the private key of the key pair you named in `key_name`, and wait for first-boot provisioning to finish (a few minutes):

```sh
cd terraform
ssh -i ~/.ssh/my-key-pair.pem ubuntu@"$(terraform output -raw fqdn)" cloud-init status --wait
ssh -i ~/.ssh/my-key-pair.pem ubuntu@"$(terraform output -raw fqdn)"
```

On the VPS, install the Linux binary (see [Installation](#installation)):

```sh
sudo curl -fsSL -o /usr/local/bin/tfe-env \
  https://github.com/npezzotti/tfe-env/releases/latest/download/tfe-env-linux-amd64
sudo chmod +x /usr/local/bin/tfe-env
tfe-env --version
```

Or build from source (Node.js 24 is already installed):

```sh
git clone https://github.com/npezzotti/tfe-env.git && cd tfe-env
npm ci && npm run build && sudo npm link
```

> **Development tip:** from the repository root on your machine, `scripts/remote.sh` syncs your working copy to the VPS with `rsync` and runs it with `npm run dev`:
>
> ```sh
> export TFE_ENV_DEV_USER=ubuntu TFE_ENV_DEV_HOST=$(terraform -chdir=terraform output -raw fqdn)
> scripts/remote.sh status
> ```

### 3. How certificate requests work

When `acme.enabled` is `true`, tfe-env requests the certificate from Let's Encrypt instead of generating a self-signed one. The code lives in [`src/acme/`](src/acme).

| File                                                                                                     | Role                                                                                                                                                                                                                                                                                 |
| -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [`src/tls/tls.ts`](src/tls/tls.ts)                                                                      | Integration point. `createCertProvider()` returns `AcmeCertProvider` when ACME is enabled, otherwise the self-signed provider. `ensureCerts()` only issues when the hostname changed or a cert file is missing. `writeCerts()` saves the files atomically.                   |
| [`src/acme/acme.ts`](src/acme/acme.ts)                                                                  | `AcmeCertProvider.issue()` drives the request through [`acme-client`](https://github.com/publishlab/node-acme-client): selects the staging or production directory, creates a CSR for the hostname, and calls `client.auto()`.                                                  |
| [`src/acme/account.ts`](src/acme/account.ts)                                                            | `loadOrCreateAccountKey()` keeps your ACME account key at `~/.local/share/tfe-env/acme/account.key` (mode `0600`) so the same account is reused.                                                                                                                               |
| [`src/acme/challenges.ts`](src/acme/challenges.ts)                                                      | `createChallengeHandler()` picks the handler for the configured challenge. `createDns01Handler()` publishes and removes the TXT record. `createHttp01Handler()` serves the token on port 80.                                                                                   |
| [`src/acme/providers/`](src/acme/providers)                                                             | `DnsProvider` interface (`types.ts`) with two implementations: `route53.ts` (automatic) and `manual.ts` (prompts you, so it needs an interactive terminal). `dns-utils.ts` polls public resolvers (8.8.8.8, 1.1.1.1) until the TXT record is visible, for up to 5 minutes. |
| [`src/lifecycle/start.ts`](src/lifecycle/start.ts), [`src/lifecycle/renew.ts`](src/lifecycle/renew.ts) | Callers. `start` runs `ensureCerts()` before creating the container. `renew` always requests a new certificate.                                                                                                                                                                |

```mermaid
sequenceDiagram
  participant S as lifecycle/start.ts
  participant T as tls/tls.ts
  participant A as acme/acme.ts
  participant C as acme/challenges.ts
  participant D as DNS provider (route53)
  participant LE as Let's Encrypt
  S->>T: ensureCerts(config, workDir)
  T->>A: AcmeCertProvider.issue(hostname)
  A->>A: load or create account key, create CSR
  A->>LE: client.auto(csr, email)
  LE-->>A: dns-01 challenge
  A->>C: handler.create()
  C->>D: createTxtRecord(_acme-challenge.hostname)
  C->>D: waitForPropagation()
  A->>LE: challenge ready
  LE->>D: look up TXT record
  LE-->>A: signed certificate chain
  A->>C: handler.remove()
  C->>D: deleteTxtRecord()
  A-->>T: cert, key, caBundle
  T->>T: writeCerts() to the certs directory
```

The files end up in `~/.local/share/tfe-env/certs/` (`cert.pem`, `key.pem`, `bundle.pem`, and a `hostname` marker). That directory is mounted into the container at `/etc/ssl/private/terraform-enterprise` and referenced by the `TFE_TLS_*` variables.

**Choosing a challenge**

| Challenge                | How it validates                                     | Use when                                                                                                                                                                                                                                                                                                                                  |
| ------------------------ | ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `dns-01` + `route53` | Creates a TXT record through the instance role.      | **Recommended for this Terraform setup.** Fully automatic, including renewal, and does not need port 80.                                                                                                                                                                                                                            |
| `dns-01` + `manual`  | Prompts you to add the TXT record by hand.           | Your DNS is not in Route 53. It cannot run unattended, so it cannot be scheduled.                                                                                                                                                                                                                                                         |
| `http-01`              | Starts a temporary web server on port 80 of the VPS. | The hostname already resolves to the VPS and port 80 is free. Binding port 80 needs privileges: `user_data.sh` grants them to the `node` binary, so run a source build (`npm link` or `node bin/tfe-env.js`), not the standalone binary. While TFE is running it holds port 80, so run `tfe-env stop` before `tfe-env renew`. |

### 4. Request a Let's Encrypt certificate

On the VPS, create the base configuration. Use the `fqdn` Terraform output as the hostname (for example `tfe-env.example.com`):

```sh
tfe-env init
```

Open the config with `tfe-env config --edit` (uses `$EDITOR`, default `vi`) and add the `acme` block. Keep the values that `init` generated:

```json
{
  "image": "images.releases.hashicorp.com/hashicorp/terraform-enterprise:<tag>",
  "hostname": "tfe-env.example.com",
  "licenseKey": "<license>",
  "encryptionPassword": "<generated by init>",
  "iactToken": "<generated by init>",
  "acme": {
    "enabled": true,
    "email": "you@example.com",
    "staging": true,
    "challenge": "dns-01",
    "dnsProvider": "route53",
    "dnsProviderConfig": { "region": "us-east-1" }
  }
}
```

| Key                          | Description                                                                                                                                                 |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `staging`                  | `true` uses the Let's Encrypt staging CA, which has generous rate limits but issues certificates that browsers do not trust. Prove the setup there first. |
| `challenge`                | Always set it explicitly: `dns-01` or `http-01`.                                                                                                        |
| `dnsProviderConfig.region` | AWS region for the Route 53 client. Optional `hostedZoneId` skips zone lookup. Credentials come from the instance profile, so none go in the file.        |

Start the environment. This validates the domain (TXT record created, checked, and removed), saves the certificate, pulls the image, and starts TFE:

```sh
tfe-env -d start   # -d shows each ACME step
```

Once the staging run works, switch to a trusted production certificate. `renew` always requests a new certificate, and TFE reads certificates at startup, so restart afterwards:

```sh
tfe-env config --edit   # set "staging": false
tfe-env renew
tfe-env stop
tfe-env start
```

Finally, open the printed `IACT endpoint` URL to create the admin user, as in [Running locally](#5-create-the-admin-user).

### 5. Verify the deployment

From the `terraform/` directory on your machine:

```sh
HOST=$(terraform output -raw fqdn)
EIP=$(terraform output -raw eip)

# DNS: should print the Elastic IP
dig +short "$HOST"
echo "expected: $EIP"

# Firewall: port 443 reachable
nc -vz "$HOST" 443

# Certificate: issuer, subject, and validity dates
echo | openssl s_client -connect "$HOST:443" -servername "$HOST" 2>/dev/null \
  | openssl x509 -noout -issuer -subject -dates

# Certificate: subject alternative names
echo | openssl s_client -connect "$HOST:443" -servername "$HOST" 2>/dev/null \
  | openssl x509 -noout -text | grep -A1 'Subject Alternative Name'

# Application: expect 200 over trusted HTTPS (add -k only for a staging certificate)
curl -sS -o /dev/null -w '%{http_code}\n' "https://$HOST/api/v1/health/readiness"
```

| Check                   | Expected                                                                                       |
| ----------------------- | ---------------------------------------------------------------------------------------------- |
| `dig`                 | The Elastic IP.                                                                                |
| `issuer`              | `O = Let's Encrypt` for production. A staging certificate shows `(STAGING)` in the issuer. |
| `subjectAltName`      | `DNS:<your hostname>`.                                                                       |
| `curl` without `-k` | `200`. A certificate verification error means a staging or wrong certificate.                |

On the VPS:

```sh
tfe-env status                                                          # container running, health healthy
tfe-env logs --tail 50
openssl x509 -in ~/.local/share/tfe-env/certs/cert.pem -noout -enddate  # expiry
```

**Troubleshooting**

- `TXT record ... did not propagate`: confirm the zone is public and delegated from your registrar (`dig NS example.com`).
- `No Route53 hosted zone found` or `AccessDenied`: the hostname must be inside the zone you passed to Terraform, because the IAM policy only covers that zone's `_acme-challenge.*` TXT records.
- AWS region errors from the Route 53 client: set `dnsProviderConfig.region`.
- Re-run with `tfe-env -d start` for detailed ACME output.

### 6. Renew the certificate

Let's Encrypt certificates are valid for 90 days. tfe-env does not renew on its own, so schedule it. With `dns-01` + `route53`, renewal runs unattended. Requesting the certificate first means a failure leaves the running environment untouched. Add a monthly cron job on the VPS:

```sh
( crontab -l 2>/dev/null; echo '0 3 1 * * { /usr/local/bin/tfe-env renew && /usr/local/bin/tfe-env stop && /usr/local/bin/tfe-env start; } >> $HOME/tfe-env-renew.log 2>&1' ) | crontab -
crontab -l
```

The restart causes a few minutes of downtime while TFE becomes healthy again. Run the same three commands by hand at any time.

### Operating notes

- **Idle shutdown:** the CloudWatch alarm stops the instance after an hour of low CPU. The Elastic IP and DNS record are kept, but the TFE container does not restart by itself. Restart with `aws ec2 start-instances --instance-ids "$(terraform output -raw instance_id)"`, SSH in, and run `tfe-env stop && tfe-env start`. The `stop` is needed because tfe-env still records the environment as running and would skip the start. If the instance was stopped past the certificate's expiry, run `tfe-env renew` before `start`, because `start` does not re-issue existing certificates. To disable the alarm, remove `aws_cloudwatch_metric_alarm.tfe_env` from `terraform/main.tf`.
- **Port 80:** `dns-01` does not need it. You may remove the `allow_http_ipv4` rule in `main.tf` if you don't want it open. Keep outbound HTTPS and DNS open, because the instance calls the Let's Encrypt and Route 53 APIs and checks public resolvers.
- **Terraform state** is stored locally in `terraform/` and is git-ignored. Back it up or configure a remote backend if others will manage the VPS.
- **Teardown:** run `tfe-env destroy` on the VPS, then `terraform destroy` locally.

## Running as an MCP server

`tfe-env mcp` exposes the environment (status, config, logs, and optionally destructive operations) to [Model Context Protocol](https://modelcontextprotocol.io) clients. Two transports are supported:

| Transport                 | Flag                                  | Use when                                                                                                                                                  |
| ------------------------- | ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `stdio` (default)         | `--transport stdio` or no flag        | The client launches `tfe-env` itself and talks over stdin/stdout. One client, same machine.                                                               |
| `streamable-http`         | `--transport streamable-http`         | **Recommended for remote use.** A long-lived service (for example on the [VPS](#deploying-remotely)) that many clients reach over HTTP on a single `/mcp` endpoint. |

Options for `tfe-env mcp`:

| Option                                       | Environment variable | Default     | Description                                                                                       |
| -------------------------------------------- | -------------------- | ----------- | ------------------------------------------------------------------------------------------------- |
| `--transport <stdio\|streamable-http>`       |                      | `stdio`     | Transport protocol for MCP server communication.                                                  |
| `--host <host>`                              | `TFE_ENV_MCP_HOST`   | `127.0.0.1` | Interface to bind. `streamable-http` only.                                                        |
| `--port <port>`                              | `TFE_ENV_MCP_PORT`   | `3000`      | Port to listen on. `streamable-http` only.                                                        |
|                                              | `TFE_ENV_MCP_TOKEN`  | unset       | Bearer token clients must send. `streamable-http` only. Environment only, so it never shows up in `ps`. |
| `--allow-destructive`                        |                      | off         | Register tools that stop or replace the environment.                                              |
| `--allow-secrets`                            |                      | off         | Let tools return unredacted secrets.                                                              |

### stdio

Register the command in your MCP client. For example, in `mcp.json`:

```json
{
  "mcpServers": {
    "tfe-env": {
      "command": "tfe-env",
      "args": ["mcp"]
    }
  }
}
```

### Streamable HTTP

```sh
export TFE_ENV_MCP_TOKEN="$(openssl rand -hex 32)"
tfe-env mcp --transport streamable-http --port 3000
```

The server listens on `http://<host>:<port>` and serves:

| Endpoint        | Purpose                                                                                                                                       |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /mcp`     | Client-to-server JSON-RPC. The first request must be `initialize`; the response carries an `Mcp-Session-Id` header that the client sends on every later request. A response may be a JSON body or an event stream, so progress notifications arrive before the final result. |
| `GET /mcp`      | Optional stream for server-initiated messages (requires `Mcp-Session-Id`).                                                                    |
| `DELETE /mcp`   | Ends the session (requires `Mcp-Session-Id`).                                                                                                 |
| `GET /healthz`  | Returns `200 ok` without authentication, for monitoring.                                                                                      |

Behavior worth knowing:

- **One session per client.** Each `initialize` creates an isolated session with its own server instance. Unknown or expired session ids get `404`, and the client should re-initialize.
- **Idle sessions are closed** after 30 minutes with no open requests. A long-running tool call is never treated as idle.
- **Request bodies** are limited to 4 MiB (`413` above that). Clients must send `Accept: application/json, text/event-stream` (`406` otherwise).
- **Shutdown:** `SIGINT` and `SIGTERM` close every session and exit. If something hangs, the process forces exit after 10 seconds, inside the unit file's `TimeoutStopSec`.

Safety defaults:

- The default bind address is `127.0.0.1`. Binding to any other host **fails to start** unless `TFE_ENV_MCP_TOKEN` is set.
- When a token is set, every endpoint except `/healthz` requires `Authorization: Bearer <token>`.
- The listener speaks plain HTTP. On a public host, keep it on loopback and put a TLS reverse proxy in front (see [TLS reverse proxy](#tls-reverse-proxy)).

Clients that support Streamable HTTP servers with custom headers can connect with:

```json
{
  "mcpServers": {
    "tfe-env": {
      "type": "http",
      "url": "https://mcp.example.com/mcp",
      "headers": { "Authorization": "Bearer <token>" }
    }
  }
}
```

Client configuration keys differ between MCP clients (`type`, `transport`, `serverUrl`, and so on). Check your client's documentation for the exact names.

Quick check from any machine:

```sh
curl -sS https://mcp.example.com/healthz

# Initialize a session. The response includes an Mcp-Session-Id header.
curl -sS -i https://mcp.example.com/mcp \
  -H "Authorization: Bearer $TFE_ENV_MCP_TOKEN" \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"curl","version":"0"}}}'
```

### Run as a systemd service on the VPS

These steps assume the VPS from [Deploying remotely](#deploying-remotely) (Ubuntu 24.04, `tfe-env` installed at `/usr/local/bin/tfe-env`, user `ubuntu`).

**1. Prerequisites.** The service runs as the user that ran `tfe-env init`, because the config lives under that user's `$XDG_CONFIG_HOME` and state under `$XDG_DATA_HOME`. That user must be able to use Docker:

```sh
tfe-env --version
sudo usermod -aG docker ubuntu     # then log out and back in
docker ps
```

**2. Environment file.** Keep secrets out of the unit file and out of `ps`:

```sh
sudo install -d -m 0750 -o root -g ubuntu /etc/tfe-env
sudo tee /etc/tfe-env/mcp.env >/dev/null <<EOF
TFE_ENV_MCP_HOST=127.0.0.1
TFE_ENV_MCP_PORT=3000
TFE_ENV_MCP_TOKEN=$(openssl rand -hex 32)
EOF
sudo chown root:ubuntu /etc/tfe-env/mcp.env
sudo chmod 0640 /etc/tfe-env/mcp.env
```

Any other `TFE_ENV_*` override from [Configuration](#configuration) (for example `TFE_ENV_HOSTNAME`) can go in the same file.

**3. Unit file.** Create `/etc/systemd/system/tfe-env-mcp.service`:

```ini
[Unit]
Description=tfe-env MCP server (Streamable HTTP)
Documentation=https://github.com/npezzotti/tfe-env
After=network-online.target docker.service
Wants=network-online.target
Requires=docker.service

[Service]
Type=simple
User=ubuntu
Group=ubuntu
SupplementaryGroups=docker
WorkingDirectory=/home/ubuntu
EnvironmentFile=/etc/tfe-env/mcp.env
# Add --allow-destructive and/or --allow-secrets only if clients need them.
ExecStart=/usr/local/bin/tfe-env mcp --transport streamable-http
Restart=on-failure
RestartSec=5
# Gives SIGTERM time to close client sessions before systemd sends SIGKILL.
# tfe-env itself forces exit after 10 seconds, so keep this above that.
TimeoutStopSec=15

# Hardening. Do not use ProtectHome=true or ProtectSystem=strict:
# tfe-env needs its config and data under the user's home directory.
NoNewPrivileges=true
PrivateTmp=true
ProtectKernelTunables=true
ProtectControlGroups=true
RestrictSUIDSGID=true

# Output goes to the journal (see Logs below).
StandardOutput=journal
StandardError=journal
SyslogIdentifier=tfe-env-mcp

[Install]
WantedBy=multi-user.target
```

If `tfe-env` is installed from source via `npm link`, point `ExecStart` at the absolute path from `command -v tfe-env`. Systemd does not use your shell `PATH`.

**4. Install and start.**

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now tfe-env-mcp
```

**5. Manage the service.**

| Task                         | Command                                                                        |
| ---------------------------- | ------------------------------------------------------------------------------ |
| Status                       | `systemctl status tfe-env-mcp`                                               |
| Start / stop                 | `sudo systemctl start tfe-env-mcp` / `sudo systemctl stop tfe-env-mcp`     |
| Restart                      | `sudo systemctl restart tfe-env-mcp`                                         |
| Enable / disable at boot     | `sudo systemctl enable tfe-env-mcp` / `sudo systemctl disable tfe-env-mcp` |
| Reload unit file after edits | `sudo systemctl daemon-reload && sudo systemctl restart tfe-env-mcp`         |
| Is it running?               | `systemctl is-active tfe-env-mcp`                                            |
| Health                       | `curl -fsS http://127.0.0.1:3000/healthz`                                    |

After changing `/etc/tfe-env/mcp.env`, run `sudo systemctl restart tfe-env-mcp`. Sessions live in memory, so a restart drops them: clients receive `404` for their old session id and must re-initialize (most clients do this automatically).

**6. Logs.** The server writes to stderr, which systemd captures in the journal. Each session open and close is logged.

```sh
journalctl -u tfe-env-mcp -f                    # follow
journalctl -u tfe-env-mcp --since "1 hour ago"
journalctl -u tfe-env-mcp -p warning -b         # warnings and errors since boot
journalctl -u tfe-env-mcp --disk-usage
```

### TLS reverse proxy

Keep the service on `127.0.0.1` and terminate TLS in front of it. The proxy must not buffer responses, or streamed progress and notifications reach clients late or all at once.

> **Port 443 conflict:** `tfe-env start` publishes Terraform Enterprise on ports 443 and 80 of the VPS. A proxy for MCP cannot share those ports. Either listen on another port (for example `8443`, and open it in the security group), or reach the service through an SSH tunnel: `ssh -L 3000:127.0.0.1:3000 ubuntu@<fqdn>`, then connect clients to `http://127.0.0.1:3000/mcp`. The tunnel needs no extra open port and no TLS setup.

The simplest setup reuses the certificate tfe-env already generated for the TFE hostname, served by nginx on port `8443`. With a [Let's Encrypt certificate](#4-request-a-lets-encrypt-certificate) clients trust it as is. The default self-signed certificate also works, but clients must skip verification (`curl -k`). Alternatively, use your own certificate for a separate name such as `mcp.example.com` and change the two `ssl_certificate*` paths.

**1. Locate the certificate.** tfe-env writes it to `certs/` in its data directory (`$XDG_DATA_HOME/tfe-env`, default `~/.local/share/tfe-env`; for `ubuntu` on the VPS, `/home/ubuntu/.local/share/tfe-env/certs/`):

| File         | Use                                                                                  |
| ------------ | ------------------------------------------------------------------------------------ |
| `cert.pem`   | Certificate. With Let's Encrypt it includes the intermediate chain.                  |
| `key.pem`    | Private key, mode `0600`, owned by the user that ran `tfe-env start`.                |
| `bundle.pem` | CA bundle for TFE (same content as `cert.pem`). Not needed by nginx.                 |

**2. Configure nginx.** Create `/etc/nginx/conf.d/tfe-env-mcp.conf`. nginx needs absolute paths, so `~` does not work. Replace `<tfe-hostname>` with your tfe-env `hostname`:

```nginx
server {
    listen 8443 ssl;
    server_name <tfe-hostname>;

    ssl_certificate     /home/ubuntu/.local/share/tfe-env/certs/cert.pem;
    ssl_certificate_key /home/ubuntu/.local/share/tfe-env/certs/key.pem;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Connection "";
        proxy_buffering off;
        proxy_cache off;
        proxy_read_timeout 1h;
    }
}
```

**3. Permissions.** Leave `key.pem` as is and do not copy it elsewhere. The nginx master process runs as root and reads the key at startup, before the workers drop privileges, so no change is needed. If nginx runs as another user, grant it read access to the key (`setfacl -m u:<nginx-user>:r key.pem`) and execute access on each parent directory.

**4. Validate and reload.**

```sh
sudo nginx -t                                   # checks the config and that the certificate files are readable
sudo systemctl reload nginx                     # applies the change without dropping connections
curl -fsS https://<tfe-hostname>:8443/healthz   # add -k for a self-signed certificate
```

nginx reads the files only at start or reload. tfe-env replaces them when the hostname changes or on `tfe-env renew`, so reload nginx afterwards. For the cron job in [Renew the certificate](#6-renew-the-certificate), append `&& sudo systemctl reload nginx` (the cron user needs passwordless sudo for it, or use root's crontab).

### Best practices

- **Prefer the tunnel or a firewall.** The security group created by `terraform/` opens only 22, 80, and 443. Do not open the MCP port to the internet without a token and TLS.
- **Always set `TFE_ENV_MCP_TOKEN`** on any non-loopback listener. Rotate it by editing the env file and restarting the service.
- **Keep `--allow-destructive` and `--allow-secrets` off** unless a client needs them. With them on, anyone holding the token can stop or replace the environment and read license and encryption secrets.
- **Run as a dedicated or existing non-root user.** Docker group membership is effectively root on the host, so treat the token accordingly.
- **Protect the env file:** mode `0640`, owned by `root:<service group>`.
- **Pin the binary** to a released version rather than `latest` for repeatable deployments.
- **Remember the idle-shutdown alarm** from [Operating notes](#operating-notes): when the instance stops, the MCP service stops with it, and starts again at boot because it is enabled.

## Commands

| Command     | Description                                                                                                        |
| ----------- | ------------------------------------------------------------------------------------------------------------------ |
| `init`    | Write the default config file (`--reconfigure` to re-run the prompts)                                            |
| `config`  | View or manage the configuration                                                                                   |
| `start`   | Pull images, generate certificates, and start the environment                                                      |
| `stop`    | Stop the running containers (volumes are preserved)                                                                |
| `destroy` | Remove the container, volumes, data, and certificates (`--yes` skips prompt)                                     |
| `status`  | Show container status and Terraform Enterprise health                                                              |
| `logs`    | Stream or tail container logs (`--follow`, `--tail`, `--since`, `--until`)                                 |
| `exec`    | Run a command inside the Terraform Enterprise container                                                            |
| `info`    | Print resolved configuration (env vars, ports, image tag, working directory)                                       |
| `renew`   | Renew the Let's Encrypt certificate                                                                                |
| `mcp`     | Run as an MCP server over stdio or HTTP (`--transport`). See [Running as an MCP server](#running-as-an-mcp-server) |

Global options: `-c, --config <path>` to use a different config file, and `-d, --debug` for verbose output. Run `tfe-env --help` for details.

## Configuration

`tfe-env init` writes the configuration to `$XDG_CONFIG_HOME/tfe-env/config.json` (default: `~/.config/tfe-env/config.json`). Generated certificates and data are stored under `$XDG_DATA_HOME/tfe-env` (default: `~/.local/share/tfe-env`).

Required settings:

| Key                    | Description                           |
| ---------------------- | ------------------------------------- |
| `image`              | Terraform Enterprise container image  |
| `hostname`           | Hostname the environment is served on |
| `licenseKey`         | Terraform Enterprise license          |
| `encryptionPassword` | Generated automatically by `init`   |

Optional settings include `iactToken`, `capacityConcurrency`, `capacityMemory`, `tfeRunPipelineImage`, `tls`, and `acme` (Let's Encrypt via `http-01` or `dns-01` with the `route53` or `manual` provider).

Some values can be overridden with environment variables:

| Variable                         | Overrides               |
| -------------------------------- | ----------------------- |
| `TFE_ENV_IMAGE`                | `image`               |
| `TFE_ENV_HOSTNAME`             | `hostname`            |
| `TFE_ENV_LICENSE`              | `licenseKey`          |
| `TFE_ENV_ENCRYPTION_PASSWORD`  | `encryptionPassword`  |
| `TFE_ENV_CAPACITY_CONCURRENCY` | `capacityConcurrency` |
| `TFE_ENV_CAPACITY_MEMORY`      | `capacityMemory`      |

## Development

```sh
npm ci              # install dependencies
npm run dev -- <command>   # run the CLI from source
npm run typecheck   # type-check source and tests
npm test            # run tests
npm run build       # compile to dist/
```
