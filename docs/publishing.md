# Publishing

Repository: `karimi-mohammad/opencode-api-gateway`
Renamed from `karimi-mohammad/claude-code-opencode-proxy`; GitHub redirects the
old URLs, so existing clones keep working.

## 1. Repository settings

```bash
gh repo edit karimi-mohammad/opencode-api-gateway \
  --description "Local API gateway that adapts Claude Code and Qoder (Anthropic/OpenAI) to the OpenCode v2 free tier" \
  --add-topic opencode --add-topic claude-code --add-topic qoder \
  --add-topic api-gateway --add-topic proxy --add-topic anthropic --add-topic openai
```

## 2. Push the branch and open a PR

The work lives on `feat/opencode-v2-parity`:

```bash
git push -u origin feat/opencode-v2-parity
gh pr create --fill --base main
```

After review/merge, tag the release:

```bash
git tag -a v2.0.0 -m "OpenCode API Gateway 2.0.0"
git push origin v2.0.0
gh release create v2.0.0 --generate-notes --title "v2.0.0 — Claude Code + Qoder"
```

## 3. Before publishing

- [ ] `npm test` passes (42+ tests)
- [ ] `npm pack --dry-run` contains no `data/`, `logs/`, `.env` or dumps
- [ ] README links resolve (`docs/adding-a-client.md`, `LICENSE`)
- [ ] no secrets in `git log -p` (keys live only in ignored `data/`)
- [ ] package name/description/repository match the repository name

## 4. Notes

- The package is not intended for the npm registry; it is a local tool. The
  `files` field keeps the tarball small if you ever publish it.
- Keep `data/` and `logs/` out of the release; they are git-ignored.
- On this machine `gh auth status` may claim “not logged in” even though a
  token is present in the keyring. `gh auth token` still returns it; prefix a
  command with `GH_TOKEN=$(gh auth token)` when needed.