# Internal (production-restricted) document models

Company intellectual property. The owner (Alexander M. Harris) has full access to
develop, edit, and test these with **synthetic data**.

**Do not import these modules from any production route, checkout, or export path.**
The individualized-claims functions here (condition identification, diagnostic-code and
rating assignment, claim-specific legal argument, automated regulation-to-record application)
remain production-access-restricted pending resolution — see
`docs/modernization/IMPLEMENTATION-REPORT.md` (directive §15).

`PRODUCTION_RESTRICTED = true` is a guard flag; changing it requires owner authorization
and a documented resolution.
