# Access token identity and rollout

Block production cutover while an identifier can be reassigned during the lifetime of an outstanding access token. The legacy access token identifies the user by username. The Go bearer middleware resolves that username against the current account and loads its current roles. Reassignment breaks the link between issuance and account identity.

The access token carries no stable user ID or refresh session identifier. Issue times have second precision, and account creation timestamps are nullable. Creation and issuance can share a second for both a legitimate account and a replacement account. A timestamp comparison cannot distinguish these cases reliably.

Before enabling authenticated traffic, verify that all account-management paths prevent identifier reuse throughout the maximum accepted access-token lifetime, including outstanding tokens at cutover. Alternatively, migrate both issuers and verifiers to immutable account identifiers and retire all subject-only tokens before permitting reuse.
