package systemdstate

import (
	"context"
	"os"
	"path/filepath"
	"testing"
)

func TestParseBlocks(t *testing.T) {
	out := `Id=fynix-api.service
ActiveState=active
NRestarts=3

Id=nginx.service
ActiveState=active
NRestarts=0
`
	m := Parse(out)
	if len(m) != 2 {
		t.Fatalf("expected 2 units, got %d (%+v)", len(m), m)
	}
	fynix := m["fynix-api.service"]
	if fynix.Active != "running" || fynix.Restarts != 3 {
		t.Fatalf("unexpected fynix state: %+v", fynix)
	}
	nginx := m["nginx.service"]
	if nginx.Active != "running" || nginx.Restarts != 0 {
		t.Fatalf("unexpected nginx state: %+v", nginx)
	}
}

func TestParseMissingNRestartsIsZero(t *testing.T) {
	out := `Id=worker.service
ActiveState=inactive
`
	m := Parse(out)
	w, ok := m["worker.service"]
	if !ok {
		t.Fatalf("expected worker.service in map")
	}
	if w.Restarts != 0 {
		t.Fatalf("expected Restarts 0, got %d", w.Restarts)
	}
	if w.Active != "stopped" {
		t.Fatalf("expected stopped for inactive, got %q", w.Active)
	}
}

func TestFailedStateMapsToFailed(t *testing.T) {
	out := `Id=broken.service
ActiveState=failed
NRestarts=12
`
	m := Parse(out)
	b, ok := m["broken.service"]
	if !ok {
		t.Fatalf("expected broken.service")
	}
	if b.Active != "failed" {
		t.Fatalf("expected failed, got %q", b.Active)
	}
	if b.Restarts != 12 {
		t.Fatalf("expected Restarts 12, got %d", b.Restarts)
	}
}

func TestParseMarksJobs(t *testing.T) {
	out := `Id=oyechats-autodeploy.service
ActiveState=inactive
NRestarts=0
Type=oneshot
TriggeredBy=oyechats-autodeploy.timer

Id=nightly.service
ActiveState=inactive
NRestarts=0
Type=simple
TriggeredBy=nightly.timer

Id=setup.service
ActiveState=active
NRestarts=0
Type=oneshot
TriggeredBy=

Id=fynix-api.service
ActiveState=active
NRestarts=0
Type=simple
TriggeredBy=
`
	m := Parse(out)
	if !m["oyechats-autodeploy.service"].Job {
		t.Fatalf("a oneshot unit started by a timer is a job")
	}
	if !m["nightly.service"].Job {
		t.Fatalf("a unit started by a timer is a job even when it is not oneshot")
	}
	if !m["setup.service"].Job {
		t.Fatalf("a oneshot unit is a job")
	}
	if m["fynix-api.service"].Job {
		t.Fatalf("a long-running service is not a job")
	}
}

func TestParseSocketServicesAreJobsOnlyWhenNotEnabled(t *testing.T) {
	out := `Id=clamav-daemon.service
ActiveState=active
Type=simple
TriggeredBy=clamav-daemon.socket
UnitFileState=enabled

Id=ssh.service
ActiveState=active
Type=notify
TriggeredBy=ssh.socket
UnitFileState=disabled

Id=nightly.service
ActiveState=inactive
Type=simple
TriggeredBy=nightly.socket nightly.timer
UnitFileState=enabled
`
	m := Parse(out)
	if m["clamav-daemon.service"].Job {
		t.Fatalf("a service that starts at boot must keep running, even when it also has a socket")
	}
	if !m["ssh.service"].Job {
		t.Fatalf("a service that only its socket starts is not always running")
	}
	if !m["nightly.service"].Job {
		t.Fatalf("a service with a timer is a job even when it is enabled")
	}
}

func TestReadAsksForTheSeenAndTheFailedUnits(t *testing.T) {
	// Answers like the real systemctl: a named unit whatever its state, or the units in the wanted state
	script := `#!/bin/sh
for arg in "$@"; do
	case "$arg" in
	--state=failed) printf 'Id=backup.service\nLoadState=loaded\nActiveState=failed\nType=oneshot\n\n' ;;
	kickoff.service) printf 'Id=kickoff.service\nLoadState=loaded\nActiveState=inactive\nType=oneshot\nTriggeredBy=kickoff.timer\n\n' ;;
	run-u1.service) printf 'Id=run-u1.service\nLoadState=not-found\nActiveState=inactive\n\n' ;;
	esac
done
`
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "systemctl"), []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", dir)

	units, err := Read(context.Background(), []string{"kickoff.service", "run-u1.service"})
	if err != nil {
		t.Fatal(err)
	}
	if st := units["kickoff.service"]; !st.Job || st.Active != "stopped" {
		t.Fatalf("a job that has just finished must still be known as a job, got %+v", units)
	}
	if st := units["backup.service"]; st.Active != "failed" {
		t.Fatalf("a failed unit must be listed although nobody named it, got %+v", units)
	}
	if st, ok := units["run-u1.service"]; ok {
		t.Fatalf("a unit that no longer exists is unknown, not a service, got %+v", st)
	}

	units, err = Read(context.Background(), nil)
	if err != nil || len(units) != 1 {
		t.Fatalf("without names only the failed units are listed, got %+v (%v)", units, err)
	}
}
