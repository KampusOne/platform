# Public sign in and agent applications

The existing web preview is an approved OAuth callback host. Its five new temporary redirects point to fixed public site and agent hosts. They forward the short lived authorization code. The PKCE verifier stays in a secure, host only HttpOnly cookie on the originating site. The destination route checks the host and origin on initiation, exchanges the code using the existing Worker and forwards only the Worker’s secure HttpOnly session cookies. Return paths are fixed. No user supplied host, provider token or session travels through the redirects.

Release the web preview before enabling Google in the public website. Check Google cancellation and successful sign in from a public device. A failure should leave email access available. Apple stays disabled. No database, Android, admin access or billing changes are required. When adding another public origin, update both the Worker origin allowlist and the two callback maps together.
