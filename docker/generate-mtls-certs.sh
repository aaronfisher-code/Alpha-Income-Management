#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CERT_DIR="${1:-$SCRIPT_DIR/certs}"
mkdir -p "$CERT_DIR"

echo "Generating local TLS + Shop mTLS certificates in $CERT_DIR ..."

# 1. Server CA (signs HTTPS server cert for localhost / app.localhost / shop.localhost)
openssl genrsa -out "$CERT_DIR/server-ca.key" 2048 2>/dev/null
openssl req -x509 -new -nodes -key "$CERT_DIR/server-ca.key" -sha256 -days 825 \
  -subj "/CN=Alpha Local Server CA/O=Alpha Income" \
  -out "$CERT_DIR/server-ca.crt"

# 2. HTTPS Server Cert with SANs
cat > "$CERT_DIR/server.ext" <<'EOF'
authorityKeyIdentifier=keyid,issuer
basicConstraints=CA:FALSE
keyUsage = digitalSignature, keyEncipherment
extendedKeyUsage = serverAuth
subjectAltName = @alt_names

[alt_names]
DNS.1 = localhost
DNS.2 = app.localhost
DNS.3 = shop.localhost
DNS.4 = app.alpha.test
DNS.5 = shop.alpha.test
IP.1 = 127.0.0.1
EOF

openssl genrsa -out "$CERT_DIR/server.key" 2048 2>/dev/null
openssl req -new -key "$CERT_DIR/server.key" \
  -subj "/CN=app.alpha.test/O=Alpha Income" \
  -out "$CERT_DIR/server.csr"
openssl x509 -req -in "$CERT_DIR/server.csr" \
  -CA "$CERT_DIR/server-ca.crt" -CAkey "$CERT_DIR/server-ca.key" -CAcreateserial \
  -out "$CERT_DIR/server.crt" -days 825 -sha256 -extfile "$CERT_DIR/server.ext"

# 3. Dedicated Shop Computer Client CA (ONLY certs signed by this CA are accepted on shop.localhost)
openssl genrsa -out "$CERT_DIR/shop-ca.key" 2048 2>/dev/null
openssl req -x509 -new -nodes -key "$CERT_DIR/shop-ca.key" -sha256 -days 1825 \
  -subj "/CN=Alpha Shop Computers CA/O=Alpha Income" \
  -out "$CERT_DIR/shop-ca.crt"

cat > "$CERT_DIR/client.ext" <<'EOF'
authorityKeyIdentifier=keyid,issuer
basicConstraints=CA:FALSE
keyUsage = digitalSignature
extendedKeyUsage = clientAuth
EOF

# 4. Authorized Shop PC #1 client certificate (+ .p12 bundle for Windows/Chrome import)
openssl genrsa -out "$CERT_DIR/shop-pc-1.key" 2048 2>/dev/null
openssl req -new -key "$CERT_DIR/shop-pc-1.key" \
  -subj "/CN=Front-Counter-PC-1/O=Alpha Shop" \
  -out "$CERT_DIR/shop-pc-1.csr"
openssl x509 -req -in "$CERT_DIR/shop-pc-1.csr" \
  -CA "$CERT_DIR/shop-ca.crt" -CAkey "$CERT_DIR/shop-ca.key" -CAcreateserial \
  -out "$CERT_DIR/shop-pc-1.crt" -days 1095 -sha256 -extfile "$CERT_DIR/client.ext"
openssl pkcs12 -export \
  -inkey "$CERT_DIR/shop-pc-1.key" \
  -in "$CERT_DIR/shop-pc-1.crt" \
  -certfile "$CERT_DIR/shop-ca.crt" \
  -passout pass:alpha-shop-local \
  -out "$CERT_DIR/shop-pc-1.p12"

# 5. Untrusted client certificate (signed by a rogue CA, for negative mTLS tests)
openssl genrsa -out "$CERT_DIR/rogue-ca.key" 2048 2>/dev/null
openssl req -x509 -new -nodes -key "$CERT_DIR/rogue-ca.key" -sha256 -days 30 \
  -subj "/CN=Untrusted Rogue CA" \
  -out "$CERT_DIR/rogue-ca.crt"
openssl genrsa -out "$CERT_DIR/untrusted-client.key" 2048 2>/dev/null
openssl req -new -key "$CERT_DIR/untrusted-client.key" \
  -subj "/CN=Fake-Shop-PC" \
  -out "$CERT_DIR/untrusted-client.csr"
openssl x509 -req -in "$CERT_DIR/untrusted-client.csr" \
  -CA "$CERT_DIR/rogue-ca.crt" -CAkey "$CERT_DIR/rogue-ca.key" -CAcreateserial \
  -out "$CERT_DIR/untrusted-client.crt" -days 30 -sha256 -extfile "$CERT_DIR/client.ext"

rm -f "$CERT_DIR"/*.csr "$CERT_DIR"/*.ext "$CERT_DIR"/*.srl

echo "Generated certificates:"
ls -1 "$CERT_DIR"
echo ""
echo "Windows Chrome/Edge silent auto-select registry policy example:"
echo '  HKLM\SOFTWARE\Policies\Google\Chrome\AutoSelectCertificateForUrls\1 ='
echo '    {"pattern":"https://shop.yourdomain.com","filter":{"ISSUER":{"CN":"Alpha Shop Computers CA"}}}'
