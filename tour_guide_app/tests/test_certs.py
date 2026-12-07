from cryptography import x509

from guide.certs import ensure_certificate


def _ips(path):
    cert = x509.load_pem_x509_certificate(path.read_bytes())
    san = cert.extensions.get_extension_for_class(x509.SubjectAlternativeName).value
    return {str(ip) for ip in san.get_values_for_type(x509.IPAddress)}


def test_certificate_created_reused_and_refreshed(tmp_path):
    cert, key = ensure_certificate(tmp_path, ["192.168.43.10"], ["laptop"])
    assert {"192.168.43.10", "127.0.0.1"} <= _ips(cert) and key.exists()
    first = cert.read_bytes()

    cert2, _ = ensure_certificate(tmp_path, ["192.168.43.10"])
    assert cert2.read_bytes() == first          # same IPs -> reused

    cert3, _ = ensure_certificate(tmp_path, ["10.0.0.7"])   # hotspot gave a new IP
    assert "10.0.0.7" in _ips(cert3) and cert3.read_bytes() != first
