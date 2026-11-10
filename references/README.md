# Upstream references

OpenCowork was inspected as a possible interface foundation. Its repository and pinned revision are in `upstream.json`. The local `open-cowork/` clone is a reference checkout and is intentionally excluded from this repository's Git history.

To recreate the inspected checkout from the IC Patriot root:

```sh
git clone https://github.com/OpenCoworkAI/open-cowork.git references/open-cowork
git -C references/open-cowork checkout e94ee2c50239e64ba0e18921e339d49b93dae31f
```

Do not run these commands over an existing reference checkout. OpenCowork is an Electron desktop app; the proposed web application requires a browser transport and backend services. No upstream application code has yet been incorporated. Preserve upstream license notices when adapting code.
