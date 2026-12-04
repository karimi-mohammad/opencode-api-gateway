# Publishing

Current repository: `karimi-mohammad/claude-code-opencode-proxy`
Planned name: `karimi-mohammad/opencode-api-gateway`

GitHub redirects the old URLs after a rename, so existing clones keep working.

## 1. Rename the repository

`gh` must be authenticated first:

```bash
gh auth login
gh repo rename opencode-api-gateway --repo karimi-mohammad/claude-code-opencode-proxy --yes
```

Then point the local remote at the new name (GitHub usually updates it for you;
verify):

```bash
git remote set-url origin https://github.com/karimi-mohammad/opencode-api-gateway
git remote -v
```

## 2. Update the description and topics

```bash
gh repo edit --description "Local API gateway that adapts Claude Code and Qoder (Anthropic/OpenAI) to the OpenCode v2 free tier" \
  --add-topic opencode --add-topic claude-code --add-topic qoder \
  --add-topic api-gateway --add-topic proxy --add-topic anthropic --add-topic openai
```

## 3. Push the branch and open a PR

The work currently lives on `feat/opencode-v2-parity`:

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

## 4. Before publishing

- [ ] `npm test` passes (42+ tests)
- [ ] `npm pack --dry-run` contains no `data/`, `logs/`, `.env` or dumps
- [ ] README links resolve (`docs/adding-a-client.md`, `LICENSE`)
- [ ] no secrets in `git log -p` (keys live only in ignored `data/`)
- [ ] package name/description/repository match the new repository name

## 5. Notes

- The package is not intended for the npm registry; it is a local tool. The
  `files` field keeps the tarball small if you ever publish it.
- Keep `data/` and `logs/` out of the release; they are git-ignored.