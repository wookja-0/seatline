// Package contract: 이벤트 계약 테스트(docs/events.md). api/events/<type>.json 스키마로 이벤트 공통 형식(envelope)을 검증한다.
package contract

import (
	"bytes"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"github.com/santhosh-tekuri/jsonschema/v6"
)

type Validator struct {
	dir     string
	mu      sync.Mutex
	schemas map[string]*jsonschema.Schema
}

// New: dir 는 api/events 경로(테스트에서는 레포 루트 기준 상대 경로).
func New(dir string) *Validator {
	return &Validator{dir: dir, schemas: map[string]*jsonschema.Schema{}}
}

// RepoEventsDir: 현재 디렉터리에서 위로 올라가며 api/events 를 찾는다.
func RepoEventsDir() string {
	d, _ := os.Getwd()
	for i := 0; i < 6; i++ {
		p := filepath.Join(d, "api", "events")
		if st, err := os.Stat(p); err == nil && st.IsDir() {
			return p
		}
		d = filepath.Dir(d)
	}
	return "api/events"
}

func (v *Validator) schema(typ string) (*jsonschema.Schema, error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	if s, ok := v.schemas[typ]; ok {
		return s, nil
	}
	c := jsonschema.NewCompiler()
	path := filepath.Join(v.dir, typ+".json")
	b, err := os.ReadFile(path)
	if err != nil {
		return nil, fmt.Errorf("스키마 없음 %s: %w", typ, err)
	}
	doc, err := jsonschema.UnmarshalJSON(bytes.NewReader(b))
	if err != nil {
		return nil, err
	}
	if err := c.AddResource(path, doc); err != nil {
		return nil, err
	}
	s, err := c.Compile(path)
	if err != nil {
		return nil, err
	}
	v.schemas[typ] = s
	return s, nil
}

// Validate: 이벤트 JSON 하나를 type 필드의 스키마로 검증
func (v *Validator) Validate(raw []byte) error {
	var head struct{ Type string }
	if err := json.Unmarshal(raw, &head); err != nil || head.Type == "" {
		return fmt.Errorf("이벤트 type 없음: %s", truncate(raw))
	}
	s, err := v.schema(head.Type)
	if err != nil {
		return err
	}
	doc, err := jsonschema.UnmarshalJSON(bytes.NewReader(raw))
	if err != nil {
		return err
	}
	if err := s.Validate(doc); err != nil {
		return fmt.Errorf("%s: %v", head.Type, err)
	}
	return nil
}

// Examples: api/events/examples/*.json (type → 원문)
func Examples(dir string) (map[string][]byte, error) {
	files, err := filepath.Glob(filepath.Join(dir, "examples", "*.json"))
	if err != nil {
		return nil, err
	}
	out := map[string][]byte{}
	for _, f := range files {
		b, err := os.ReadFile(f)
		if err != nil {
			return nil, err
		}
		out[strings.TrimSuffix(filepath.Base(f), ".json")] = b
	}
	return out, nil
}

func truncate(b []byte) string {
	if len(b) > 120 {
		return string(b[:120]) + "…"
	}
	return string(b)
}
