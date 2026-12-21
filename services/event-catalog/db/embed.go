// Package db: goose 마이그레이션 embed
package db

import "embed"

//go:embed migrations/*.sql
var Migrations embed.FS
