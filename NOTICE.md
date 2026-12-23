# Third-party notices

Rolefit bundles the following third-party data and fonts.

## Occupation data (`apps/backend/assets/headline/occupations.json`)

- **ESCO** v1.2.1 occupations and **ISCO-08** unit groups. This product uses
  the ESCO classification of the European Commission. Source and reuse terms:
  <https://esco.ec.europa.eu/en/about-esco/faq>.
- **O\*NET** 31.1 database, U.S. Department of Labor, Employment and Training
  Administration, used under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
  Source: <https://www.onetcenter.org/database.html>. Rolefit extracts English
  labels, descriptions and work activities. The U.S. Department of Labor has
  not approved, endorsed or tested this application.

Details and how to rebuild: [apps/backend/assets/headline/README.md](apps/backend/assets/headline/README.md).

## Fonts (`apps/backend/assets/fonts`)

Used in the resume PDF templates as metric-compatible stand-ins for Calibri,
Arial and Cambria. All under the [SIL Open Font License 1.1](https://openfontlicense.org)
(full text in each font folder's `OFL.txt`):

- **Carlito** — Copyright 2013 The Carlito Project Authors.
- **Liberation Sans** — Digitized data copyright (c) 2010 Google Corporation;
  Copyright (c) 2012 Red Hat, Inc. Reserved Font Name "Liberation".
- **Caladea** — Copyright 2012 The Caladea Project Authors.

## Local headline model

`Xenova/all-MiniLM-L6-v2` (Apache-2.0), downloaded on first start into
`apps/backend/.dev/headline-models` (not committed).
