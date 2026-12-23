# Occupation reference data

`occupations.json` is the offline English occupational catalog used for professional headline classification. It includes the ESCO v1.2.1 occupation concepts and ISCO-08 unit groups, together with O*NET 31.1 occupation descriptions, alternate titles and core tasks.

This product uses the ESCO classification of the European Commission. Source and reuse terms: https://esco.ec.europa.eu/en/about-esco/faq.

O*NET 31.1 database, U.S. Department of Labor, Employment and Training Administration, used under CC BY 4.0. Source: https://www.onetcenter.org/database.html. The application extracts English labels, descriptions and work activities. The U.S. Department of Labor has not approved, endorsed or tested this application.

To rebuild the catalog from the public sources, run `python3 apps/backend/scripts/import-headline-occupations.py` from the repository root. The importer verifies full ESCO and ISCO coverage and preserves original source identifiers. Rebuild the local model embeddings using `npm run headline:setup -w resume-builder-backend` after a data update. Normal startup and résumé generation use the local snapshot.
