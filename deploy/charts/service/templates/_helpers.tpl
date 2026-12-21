{{- define "svc.name" -}}{{ required "name 이 필요함" .Values.name }}{{- end -}}
{{- define "svc.image" -}}
{{- $repo := .Values.image.repository | default (printf "k3d-seatline-registry:5001/%s" .Values.name) -}}
{{ $repo }}:{{ .Values.image.tag }}
{{- end -}}
{{- define "svc.labels" -}}
app: {{ include "svc.name" . }}
version: {{ .Values.version }}
app.kubernetes.io/name: {{ include "svc.name" . }}
app.kubernetes.io/part-of: seatline
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end -}}
{{- define "svc.selector" -}}
app: {{ include "svc.name" . }}
version: {{ .Values.version }}
{{- end -}}
{{- define "svc.env" -}}
- name: SERVICE_NAME
  value: {{ include "svc.name" . | quote }}
{{- range $k, $v := .Values.commonEnv }}
- name: {{ $k }}
  value: {{ $v | quote }}
{{- end }}
{{- $ovr := index (.Values.overrides | default dict) .Values.name | default dict }}
{{- range $k, $v := merge (deepCopy ($ovr.env | default dict)) .Values.env }}
- name: {{ $k }}
  value: {{ $v | quote }}
{{- end }}
{{- range .Values.envFromSecrets }}
{{- $secret := .name }}
{{- range $envName, $key := .keys }}
- name: {{ $envName }}
  valueFrom:
    secretKeyRef: { name: {{ $secret }}, key: {{ $key }} }
{{- end }}
{{- end }}
{{- end -}}
