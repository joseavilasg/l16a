# L16A

**Let's hear it again.**

Orchestration for music separation and publishing.

L16A orchestrates the separation of a track into vocals, instrumental and Dolby Atmos variants, then prepares the review, thumbnails and videos for publishing.

Discover what you missed. Experience what you heard.

## Development

The project uses `uv` for its local environment and dependencies:

```bash
uv sync --extra dev
```

Run every check:

```bash
make check
```

Or run them individually:

```bash
uv run --extra dev ruff check .
uv run --extra dev ruff format --check .
pyright
uv run --extra dev pytest --cov=l16a --cov-report=term-missing
```

## License

[MIT](LICENSE)
