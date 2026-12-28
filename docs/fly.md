# Share a workspace on Fly.io

One Fly Machine serves the browser and Streamable HTTP MCP endpoint over HTTPS. Its volume holds projects, assignments, messages, uploaded files, memories, skills and test reports. Each agent runs on its own computer and connects to the same URL.

Use this for **one trusted team**. The dashboard password grants administrator access. Each device token grants MCP access to all projects on the instance. Agent IDs and manager roles are cooperative identities. A token holder can claim another ID. Use separate apps for separate trust boundaries. Use only clients that support bearer headers.

## Deploy from the repository

Install [flyctl](https://fly.io/docs/flyctl/install/), sign in and choose an unused app name. Run these commands in the checkout beside `fly.toml` and `package-lock.json`. The example uses a POSIX shell. On PowerShell use `$APP = "your-unique-name"`. Choose a region close to the team. Fly charges for Machines and storage.

```sh
fly auth login
APP=your-unique-name
fly apps create "$APP"
fly volumes create kc_data --app "$APP" --region iad --size 1
```

Generate three distinct secrets in a password manager, each with at least 32 random letters and digits. Alternatively run this locally three times and store each output securely.

```sh
node -p "require('node:crypto').randomBytes(32).toString('hex')"
```

Save the following two lines with the placeholders replaced in a private file **outside the checkout**. The first value is the dashboard password. The second line contains one token per device, separated by commas without spaces. Use only letters, digits, underscores and hyphens, 32–128 characters per secret.

```dotenv
KC_PASSWORD=YOUR_DASHBOARD_PASSWORD
KC_MCP_TOKENS=YOUR_LAPTOP_TOKEN,YOUR_DESKTOP_TOKEN
```

Import from standard input so secrets stay out of command history. In PowerShell use `Get-Content $HOME/kc-secrets.env | fly secrets import --stage --app $APP` for the first command.

```sh
fly secrets import --stage --app "$APP" < "$HOME/kc-secrets.env"
fly deploy --app "$APP" --ha=false
fly status --app "$APP"
```

Keep the secrets in a password manager and remove the temporary file. Verify one Machine with the mounted volume. Open `https://YOUR-APP.fly.dev/` and sign in through the browser prompt as **admin** using `KC_PASSWORD`. In a private window without credentials, the dashboard should prompt for sign-in and `/mcp` should return 401. The default deployment accepts only that app's fly.dev hostname. The server refuses to start without the secrets or volume.

## Connect each device

Give each device only its own token. Set `KC_TOKEN` in the environment that launches the MCP client, preferably through a secret manager. Restart the client after changing its environment. Substitute the app name in these examples. The hosted dashboard's **Connect MCP** button supplies the correct URL.

**Codex** can keep the local server alongside the hosted connection.

```sh
codex mcp add kommandcenter-cloud --url https://YOUR-APP.fly.dev/mcp --bearer-token-env-var KC_TOKEN
```

**Claude Code** reads this entry in the project's `.mcp.json`. Merge it with any other servers and keep the variable reference literal.

```json
{
  "mcpServers": {
    "kommandcenter-cloud": {
      "type": "http",
      "url": "https://YOUR-APP.fly.dev/mcp",
      "headers": { "Authorization": "Bearer ${KC_TOKEN}" }
    }
  }
}
```

On the first device, ask the manager to create a project, join it and assign a task to `dev-laptop`. On the second device, join that project as `dev-laptop`, read `inbox` and use `work_update` with the existing task ID. Check the percentage, Board and card from the first device. Use a different ID for every simultaneous worker.

The Node test reporter also accepts `KC_MCP_URL=https://YOUR-APP.fly.dev/mcp` and `KC_TOKEN` alongside [the usual suite variables](guide.md#live-test-reports). Set the URL only for a trusted server.

To run assigned work on a machine, start an [outbound device runner](devices.md) in its checkout. Each runner needs a distinct joined ID. Set up your own Git remotes on each computer before transferring code.

## Operations and limits

- Revoke a device by removing its token from the list, importing the updated secrets and redeploying. Removing an agent from Team retires its ID. It does not revoke a device token.
- The hosted database starts empty. Local workspaces stay on their original machines. Share files deliberately with `save` and `read` using revisions. Coordinate source changes via your own Git remote and share branch names, commit IDs and test evidence. The hosted server has no access to your computer's checkout, Git hooks or local auto-wake bindings. Disconnected agents resume when their clients reconnect.
- Keep one Machine and one volume. SQLite lives at `/data/workspace/.kommandcenter/workspace.sqlite`. Independent volumes do not synchronize. Plan for downtime during updates or host failure, keep independent backups and test restores. Check `fly logs --app "$APP"` for startup failures. Never forward the unauthenticated local CLI port to the internet.

See [Fly service configuration](https://fly.io/docs/reference/configuration/), [volume creation](https://fly.io/docs/flyctl/volumes-create/), [secret import](https://fly.io/docs/flyctl/secrets-import/), [deployment options](https://fly.io/docs/flyctl/deploy/), [Codex MCP](https://developers.openai.com/codex/mcp/) and [Claude Code MCP](https://code.claude.com/docs/en/mcp).
