# L16A

**Let's hear it again.**

Orchestration for music separation and publishing.

L16A orchestrates the separation of a track into vocals, instrumental and Dolby Atmos variants, then prepares the review, thumbnails and videos for publishing.

Discover what you missed. Experience what you heard.

## Usage

Each workspace lives under `in/<workspace>/` with its `workspace.yaml`; builds are written to `out/<workspace>/`.

```bash
uv run --extra dev l16a match christmas-came-early
uv run --extra dev l16a acquire christmas-came-early
uv run --extra dev l16a prepare christmas-came-early
uv run --extra dev l16a push christmas-came-early
uv run --extra dev l16a separate christmas-came-early
uv run --extra dev l16a pull christmas-came-early
uv run --extra dev l16a build christmas-came-early
```

The input and output roots default to `in` and `out`; override them with `workspaces_in` and `workspaces_out` under `[paths]` in `l16a.toml`.

## Development

The project uses `uv` for its local environment and dependencies, and `cspell` for spelling checks:

```bash
uv sync --extra dev
npm install -g cspell
```

Run every check:

```bash
make check
```

Or run them individually:

```bash
uv run --extra dev ruff check .
uv run --extra dev ruff format --check .
cspell lint "**/*"
pyright
uv run --extra dev pytest --cov=l16a --cov-report=term-missing
```

## License

[MIT](LICENSE)
