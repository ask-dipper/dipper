"""Generate local CA and CA-signed TLS certificates for the mock services."""

from __future__ import annotations

import subprocess
from dataclasses import dataclass
from pathlib import Path
from tempfile import TemporaryDirectory

DEFAULT_SANS = (
    "DNS:klaviyo.sim.test",
    "DNS:erp.sim.test",
    "DNS:mock.sim.test",
    "DNS:localhost",
    "IP:127.0.0.1",
    "IP:172.30.0.50",
)


@dataclass(frozen=True)
class TlsBundle:
    """Paths to the generated local CA and server certificate/key."""

    ca_cert: Path
    ca_key: Path
    server_cert: Path
    server_key: Path


def generate_tls_bundle(out_dir: Path, *, sans: tuple[str, ...] = DEFAULT_SANS) -> TlsBundle:
    """Generate a local root CA and CA-signed server certificate via `openssl`."""
    out_dir.mkdir(parents=True, exist_ok=True)
    ca_cert = out_dir / "sim-ca.crt"
    ca_key = out_dir / "sim-ca.key"
    server_cert = out_dir / "mock.crt"
    server_key = out_dir / "mock.key"

    with TemporaryDirectory() as temp:
        tmp = Path(temp)
        csr = tmp / "mock.csr"
        ext = tmp / "mock.ext"
        ext.write_text(
            "basicConstraints=CA:FALSE\n"
            "keyUsage=digitalSignature,keyEncipherment\n"
            "extendedKeyUsage=serverAuth\n"
            f"subjectAltName={','.join(sans)}\n",
            encoding="utf8",
        )

        # 1. Local root CA
        subprocess.run(
            [
                "openssl",
                "req",
                "-x509",
                "-newkey",
                "rsa:2048",
                "-nodes",
                "-sha256",
                "-days",
                "365",
                "-subj",
                "/CN=Dipper Sim Local CA",
                "-keyout",
                str(ca_key),
                "-out",
                str(ca_cert),
            ],
            check=True,
            capture_output=True,
        )

        # 2. Server key + CSR
        subprocess.run(
            [
                "openssl",
                "req",
                "-newkey",
                "rsa:2048",
                "-nodes",
                "-subj",
                "/CN=mock.sim.test",
                "-keyout",
                str(server_key),
                "-out",
                str(csr),
            ],
            check=True,
            capture_output=True,
        )

        # 3. Sign server cert with local CA + SANs
        subprocess.run(
            [
                "openssl",
                "x509",
                "-req",
                "-in",
                str(csr),
                "-CA",
                str(ca_cert),
                "-CAkey",
                str(ca_key),
                "-CAcreateserial",
                "-out",
                str(server_cert),
                "-days",
                "365",
                "-sha256",
                "-extfile",
                str(ext),
            ],
            check=True,
            capture_output=True,
        )

    return TlsBundle(
        ca_cert=ca_cert,
        ca_key=ca_key,
        server_cert=server_cert,
        server_key=server_key,
    )
