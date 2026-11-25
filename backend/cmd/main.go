// Package main is the entry point for the API server.
package main

import (
	"context"
	"fmt"
	"log/slog"
	"os"
	"os/signal"
	"syscall"

	"github.com/gin-gonic/gin"

	"github.com/totokunaga/lumei/backend/internal/di"
)

func main() {
	// main calls os.Exit only after run returns, so run's deferred cleanup and
	// signal stop run first. Calling os.Exit inside run would skip them and
	// leave the database connection open.
	if err := run(); err != nil {
		slog.Error("server exited with error", "error", err)
		os.Exit(1)
	}
}

// run builds and runs the application. It returns an error instead of exiting,
// so deferred cleanup runs before the process ends.
func run() error {
	// Set the gin mode once, here at startup, before InitializeApp builds the
	// engine with gin.New(). gin.SetMode changes a package-level global, so it
	// can't go in a constructor that tests and production both call. GIN_MODE
	// comes straight from the environment, not from config, because the mode
	// must be set before di.InitializeApp loads the configuration. An unset
	// GIN_MODE means release.
	mode := os.Getenv(gin.EnvGinMode)
	if mode == "" {
		mode = gin.ReleaseMode
	}
	gin.SetMode(mode)

	app, cleanup, err := di.InitializeApp()
	if err != nil {
		return fmt.Errorf("failed to initialize application: %w", err)
	}
	defer cleanup()

	logger := app.Logger

	// Set the configured logger as the slog default once, here at startup, so
	// package-level slog calls such as the slog.Error in main use the same
	// handler. The logger factory doesn't set the global default, so per-test
	// di.InitializeApp calls never race on it.
	slog.SetDefault(logger)

	// Cancel the context when a termination signal is received.
	ctx, stop := signal.NotifyContext(
		context.Background(),
		syscall.SIGTERM, syscall.SIGINT,
	)
	defer stop()

	if err := app.Router.Run(ctx); err != nil {
		return err
	}

	logger.Info("application shutdown complete")
	return nil
}
