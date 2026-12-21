package contract

import "testing"

// 예시 파일 자체가 스키마를 통과해야 한다(계약의 기준선)
func TestK1_ExamplesMatchSchemas(t *testing.T) {
	dir := RepoEventsDir()
	ex, err := Examples(dir)
	if err != nil || len(ex) < 12 {
		t.Fatalf("예시 %d개 %v", len(ex), err)
	}
	v := New(dir)
	for typ, raw := range ex {
		if err := v.Validate(raw); err != nil {
			t.Errorf("%s: %v", typ, err)
		}
	}
	if err := v.Validate([]byte(`{"type":"event.seats","id":"x"}`)); err == nil {
		t.Fatal("잘못된 이벤트가 통과함")
	}
}
