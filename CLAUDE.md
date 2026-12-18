# RoyalMagicalLibrary

Describes Yu-Gi-Oh! cards and writes them into different formats.

## Codebase map: graphify

A graphify knowledge graph lives in `graphify-out/` (`graph.json`, `GRAPH_REPORT.md`, `graph.html`).

- For structural or architectural questions (where X is defined, what calls Y, how EnglishReader
  feeds the scriptWriters, which modules connect), load the graphify skill and query the graph
  before searching files: `/graphify query "<question>"`, `/graphify path "A" "B"`, `/graphify explain "X"`.
- For a single lookup, plain `grep` is fine.
- The graph can be out of date: check the build date on the first line of `GRAPH_REPORT.md`. After
  large changes, rebuild with `/graphify . --update`.

## Rulings research

Never assume card interactions, if in doubt refer to `rulings/README.md`
