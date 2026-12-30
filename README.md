# BeingDB REWIND Interviews

Facts about British and international video artists, their works,
exhibitions and collaborators, taken from the
[REWIND](https://rewind.ac.uk/) archive of artists' interviews, in
[BeingDB](https://github.com/beingdb/beingdb) format. It is a showcase of
BeingDB on a large, real research dataset.

**[Ask the REWIND chatbot](https://beingdb.github.io/beingdb-rewind-interviews/)**
or **[query the facts yourself](https://beingdb.github.io/beingdb-rewind-interviews/explorer/)**,
in your browser, with nothing to install. To make a chatbot over your own facts, see
[beingdb-chatbot](https://github.com/beingdb/beingdb-chatbot#make-your-own-chatbot);
this repository is its example.

> **About the data.** The facts were extracted automatically from the
> interview transcripts. They are a research dataset, not verified catalogue
> metadata: a result means "this is recorded in the dataset", not "this is
> complete or historically correct". Each fact's supporting quote is kept in
> `metadata/evidence/`.
>
> The chatbot can also add general background from its language model, in a section
> marked "Additional AI knowledge". That part does not come from the interviews and has
> not been checked. Visitors can turn it off.

## What's here

```
predicates/          the facts: one file per predicate (114 files)
dataset.json         the dataset's id, version, title, licence and attribution
config/predicate-declarations.json   argument roles and descriptions for each predicate
metadata/evidence/   the interview quote behind each fact, per artist
chatbot.json         the chatbot's title, topic, suggestions and worked examples
explorer.json        the explorer's title, description and example queries
```

Each file in `predicates/` holds every fact for one predicate, for example
`predicates/created_by.pl`:

```prolog
%! created_by(Work, Artist)
% Relates a work to the artist or artist group who made it.
created_by(absence_of_satan, george_barber).
created_by(tape_tape, kevin_atherton).
```

The `%!` line names the arguments, and the `%` line under it describes the
predicate. BeingDB shows both when you browse the predicates.

## Query the facts

The [query explorer](https://beingdb.github.io/beingdb-rewind-interviews/explorer/) runs
queries in your browser. Use the example queries, or click **Predicates** to see what you can
ask about. The [BeingDB tutorial](https://beingdb.github.io/beingdb-wasm/tutorial/)
teaches the query language on this dataset, for example:

```text
find Work, Medium
where
  created_by(Work, kevin_atherton)
  uses_medium(Work, Medium)
```

## Maintaining this dataset

The rest of this README is for the dataset's maintainers. You don't need any
of it to use the facts.

### Edit the facts

Edit the files in `predicates/` directly:

- One fact per line, ending with a full stop: `created_by(tape_tape, kevin_atherton).`
- Every fact in a file has the same predicate name and number of arguments.
- Values are atoms (`kevin_atherton`), strings (`"The Video Stairs"`),
  numbers (`42`) or dates (`@1975`, `@1975-06`, `@1975-06-21`). See BeingDB's
  [query language](https://github.com/beingdb/beingdb/blob/main/docs/query-language.md).
- Use the same atom for the same thing everywhere, so facts join up across
  predicates: `created_by(tape_tape, kevin_atherton)` and
  `year_created(tape_tape, @1975)` together say when Kevin Atherton made
  *Tape*. Use the full name (`slade_school_of_fine_art`, not `slade`), so
  short forms and first names don't become separate entities.
- Before adding a predicate, look for an existing one that records the same
  relation (`educated_at`, not a new `studied_at`), and keep its argument
  order. A new predicate is a new file, `predicates/<name>.pl`, with a
  declaration in `config/predicate-declarations.json`.
- Keep one kind of value per argument: if a position holds atoms, don't add
  text there (a query matches only one kind).
- Lines starting with `%` are comments.

`npm run lint` checks these conventions: it fails on a predicate a
consolidation plan merged away, a predicate without roles or a description,
or an argument mixing atoms and text, and lists single-fact predicates and
atoms that may be duplicates for review.

To change a predicate's argument roles or description, edit it in
`config/predicate-declarations.json`, then run `npm install` (once) and
`npm run declarations` to update the `%!` lines in `predicates/`.

To merge predicates that record the same relation, list them in a plan file
like [`metadata/consolidation-plans/01-synonyms.json`](metadata/consolidation-plans/01-synonyms.json)
and run `npm run consolidate -- --plan <file>`. The members must have the same
number of arguments; a member whose arguments are in a different order gets an
`argumentOrder` (see [`02-general.json`](metadata/consolidation-plans/02-general.json)),
and the merged predicate can be a new name. It merges the facts, updates the
evidence in `metadata/` and logs each merge in `metadata/consolidation.json`.
Then remove the merged-away predicates from
`config/predicate-declarations.json`, declare any new one, and run
`npm run declarations`.

To merge two atoms for the same thing, run
`npm run reconcile -- old_atom=new_atom`, and add the name to
`config/entity-aliases.json` (or, for a name that means different things in
different interviews, to that interview's `idOverrides` in
`config/interviews.json`) so future extractions use the same atom.

### Publish

Every push to `main` rebuilds and publishes the site: the chatbot at
<https://beingdb.github.io/beingdb-rewind-interviews/> and the explorer at
[`explorer/`](https://beingdb.github.io/beingdb-rewind-interviews/explorer/).
[`.github/workflows/publish.yml`](.github/workflows/publish.yml) does this with
[beingdb-chatbot](https://github.com/beingdb/beingdb-chatbot)'s shared workflow; the
version named in it selects the chatbot and BeingDB versions. Pull requests only
build and check.

The build fails, leaving the published site as it was, if a fact cannot be read or
a worked example in `chatbot.json` is wrong or finds nothing. Run `npm run lint`
before pushing, and raise `version` in `dataset.json` when the facts change.

The facts are published with the site, in `data/`: `rewind-interviews.browser.json`
for [BeingDB WASM](https://github.com/beingdb/beingdb-wasm#the-javascript-api), and
`manifest.json` with its checksum, version, licence and source commit.

To build it on your own computer, see
[beingdb-chatbot](https://github.com/beingdb/beingdb-chatbot/blob/main/docs/development.md).
To only check that the facts compile, run `npm run validate`, which needs
[BeingDB](https://github.com/beingdb/beingdb/blob/main/docs/installation.md).

## License

[MIT](LICENSE). The facts, and the quotes in `metadata/evidence/`, are taken
from interviews in the [REWIND](https://rewind.ac.uk/) archive.
