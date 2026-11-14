# Changelog

`@spanlog/mcp` follows [Semantic Versioning](https://semver.org). Its version is separate from the version of the
spanlog packages. Before 1.0, a minor version can change the tools, their parameters and the text of their results.

## 0.1.0 - 2026-11-15

First release.

- `find_request` returns every line of one request, with the frames of each error stack.
- `failures` returns the newest failed requests with their failed lines that carry a stack, and failed lines with a
  stack outside any request.
- `slowest` returns the lines with the longest duration, for one service or one action when asked.
- The server reads lines of the built-in JSON writer of spanlog 0.1.0 from the files given with `--file`.
