# Security policy

## Scope

This is a **local** gateway. It binds to `127.0.0.1` by default and has no
authentication on the dashboard/API, because those manage the API keys. Do not
bind it to a public interface. If you change `CCOP_HOST`, put your own
authentication and TLS in front of it.

The request log and `logs/failed/` contain prompts, source code and tool output.
They are git-ignored; keep them local.

## Reporting

Please report vulnerabilities privately via GitHub Security Advisories
(“Report a vulnerability”) or by opening an issue **without** sensitive details.
Do not include API keys, prompts or `logs/` contents in a public issue.

## Secrets

- API keys are stored as SHA-256 digests in `data/keys.json`; the plaintext is
  returned once at creation.
- Upstream credentials are not required by this project: the free lane uses the
  keyless `Bearer public` identity.
- If a key is exposed, revoke it in the dashboard and create a new one.