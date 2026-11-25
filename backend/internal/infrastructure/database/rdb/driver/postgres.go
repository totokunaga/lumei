// Package driver provides relational database driver configuration.
package driver

import (
	"crypto/tls"
	"crypto/x509"
	"database/sql"
	"fmt"
	"os"

	"github.com/uptrace/bun/dialect/pgdialect"
	"github.com/uptrace/bun/driver/pgdriver"
	"github.com/uptrace/bun/schema"

	"github.com/totokunaga/lumei/backend/internal/config"
)

const postgresDriverName = "postgres"

// PostgresDriver implements DBDriver for PostgreSQL using bun's native pgdriver.
type PostgresDriver struct {
	cfg config.RDBConfig
}

// NewPostgresDriver creates a new PostgreSQL driver instance. It keeps the RDB
// config so Open can build a verified TLS config from the trusted CA bundle
// rather than leaving trust to what pgdriver parses out of the DSN.
func NewPostgresDriver(cfg config.RDBConfig) *PostgresDriver {
	return &PostgresDriver{cfg: cfg}
}

// Open opens a PostgreSQL database connection using pgdriver.
//
// pgdriver parses a fixed set of DSN options and never reads sslrootcert, so the
// DSN can't name a private CA. RDS chains to a private Amazon root. So when the
// SSL mode verifies the server's certificate against a CA bundle, Open builds
// the *tls.Config itself and passes it to pgdriver with WithTLSConfig. Open
// applies it after WithDSN, so it replaces the TLS config the DSN produced. The
// disable and require modes, used locally and in CI, have no root of trust, so
// Open leaves them to the DSN.
func (d *PostgresDriver) Open(dsn string) (*sql.DB, error) {
	opts := []pgdriver.Option{pgdriver.WithDSN(dsn)}

	tlsConfig, err := d.tlsConfig()
	if err != nil {
		return nil, err
	}
	if tlsConfig != nil {
		opts = append(opts, pgdriver.WithTLSConfig(tlsConfig))
	}

	return sql.OpenDB(pgdriver.NewConnector(opts...)), nil
}

// tlsConfig builds the TLS config for the SSL modes that verify against a CA. It
// returns nil for every other mode, which pgdriver's DSN parsing handles.
// verify-full checks the certificate chain against the configured root CA
// bundle, and the host name against ServerName. The host name check proves the
// connection reached the intended database and not another server.
func (d *PostgresDriver) tlsConfig() (*tls.Config, error) {
	switch d.cfg.SSLMode {
	case "verify-ca", "verify-full":
	default:
		return nil, nil
	}

	if d.cfg.SSLRootCert == "" {
		return nil, fmt.Errorf(
			"RDB_SSL_ROOT_CERT must be set when RDB_SSL_MODE is %q", d.cfg.SSLMode,
		)
	}

	rawCA, err := os.ReadFile(d.cfg.SSLRootCert)
	if err != nil {
		return nil, fmt.Errorf("failed to read RDB CA bundle: %w", err)
	}
	rootCAs := x509.NewCertPool()
	if !rootCAs.AppendCertsFromPEM(rawCA) {
		return nil, fmt.Errorf("failed to parse RDB CA bundle at %q", d.cfg.SSLRootCert)
	}

	return &tls.Config{
		MinVersion: tls.VersionTLS12,
		RootCAs:    rootCAs,
		ServerName: d.cfg.Host,
	}, nil
}

// Dialect returns the PostgreSQL dialect for bun.
func (*PostgresDriver) Dialect() schema.Dialect {
	return pgdialect.New()
}

// DriverName returns the driver name.
func (*PostgresDriver) DriverName() string {
	return postgresDriverName
}
