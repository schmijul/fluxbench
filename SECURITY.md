# Security

FluxBench is a local development preview, not a certified isolation boundary.
Treat project files, firmware, HDL and host scripts from other people as untrusted code.
Do not execute imported code with access to private files, credentials, CI secrets,
network services or hardware. Use an independently verified isolated environment;
when isolation or explicit approval is unavailable, do not run the code.

## Reporting

Do not put security-sensitive reproduction details or secrets in public issues.
Use GitHub's private vulnerability-reporting feature if enabled for this repository,
or an established private channel to the maintainer. A dedicated reporting inbox
and response-time commitment have not been established. Include the affected
revision, platform, expected behavior, minimal benign reproduction and impact.
Never attach real credentials, personal data or proprietary projects.

No release currently carries a security certification or formal support guarantee.
