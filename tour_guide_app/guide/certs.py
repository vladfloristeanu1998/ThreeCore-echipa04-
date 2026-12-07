"""Self-signed HTTPS certificate for the LAN.

Phones only allow the microphone (Web Speech API) on HTTPS pages, so the app also
serves HTTPS with a self-signed certificate. Visitors accept the browser warning
once ("Advanced -> Proceed"), then voice input works.

The certificate lists every LAN IP of the laptop. The hotspot can hand out a
new IP each time, so ``ensure_certificate`` regenerates it whenever the current
IPs are not covered.
"""

from __future__ import annotations

import datetime as dt
import ipaddress
import logging
from pathlib import Path

log = logging.getLogger(__name__)


def ensure_certificate(cert_dir: Path, ips: list[str], hostnames: list[str] | None = None) -> tuple[Path, Path] | None:
    """Return (cert, key) paths, creating/refreshing them if needed. None if impossible."""
    try:
        from cryptography import x509
        from cryptography.hazmat.primitives import hashes, serialization
        from cryptography.hazmat.primitives.asymmetric import ec
        from cryptography.x509.oid import NameOID
    except ImportError:
        log.warning("Package 'cryptography' missing -> HTTPS disabled (pip install cryptography)")
        return None

    cert_dir.mkdir(parents=True, exist_ok=True)
    cert_path, key_path = cert_dir / "lan-cert.pem", cert_dir / "lan-key.pem"
    wanted_ips = sorted(set(ips) | {"127.0.0.1"})
    wanted_names = sorted(set(hostnames or []) | {"localhost"})

    if cert_path.exists() and key_path.exists():
        try:
            cert = x509.load_pem_x509_certificate(cert_path.read_bytes())
            san = cert.extensions.get_extension_for_class(x509.SubjectAlternativeName).value
            have_ips = {str(ip) for ip in san.get_values_for_type(x509.IPAddress)}
            not_after = getattr(cert, "not_valid_after_utc", None) or cert.not_valid_after.replace(tzinfo=dt.timezone.utc)
            fresh = not_after - dt.datetime.now(dt.timezone.utc) > dt.timedelta(days=7)
            if set(wanted_ips) <= have_ips and fresh:
                return cert_path, key_path
            log.info("Certificate does not cover %s (or expires soon) -> regenerating", wanted_ips)
        except Exception as exc:  # noqa: BLE001 - corrupt file: just regenerate
            log.warning("Could not read existing certificate (%s) -> regenerating", exc)

    key = ec.generate_private_key(ec.SECP256R1())
    name = x509.Name([
        x509.NameAttribute(NameOID.COMMON_NAME, "ThreeCore Tour Guide (LAN)"),
        x509.NameAttribute(NameOID.ORGANIZATION_NAME, "ThreeCore - 25h@USV"),
    ])
    alt_names: list[x509.GeneralName] = [x509.DNSName(n) for n in wanted_names]
    for ip in wanted_ips:
        try:
            alt_names.append(x509.IPAddress(ipaddress.ip_address(ip)))
        except ValueError:
            continue
    now = dt.datetime.now(dt.timezone.utc)
    cert = (
        x509.CertificateBuilder()
        .subject_name(name)
        .issuer_name(name)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - dt.timedelta(days=1))
        .not_valid_after(now + dt.timedelta(days=365))
        .add_extension(x509.SubjectAlternativeName(alt_names), critical=False)
        .add_extension(x509.BasicConstraints(ca=False, path_length=None), critical=True)
        .add_extension(x509.ExtendedKeyUsage([x509.oid.ExtendedKeyUsageOID.SERVER_AUTH]), critical=False)
        .sign(key, hashes.SHA256())
    )
    key_path.write_bytes(key.private_bytes(
        serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))
    cert_path.write_bytes(cert.public_bytes(serialization.Encoding.PEM))
    log.info("Created self-signed certificate for %s in %s", ", ".join(wanted_ips), cert_dir)
    return cert_path, key_path
