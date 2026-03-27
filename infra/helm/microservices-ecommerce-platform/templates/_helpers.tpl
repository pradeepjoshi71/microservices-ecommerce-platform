{{- define "msep.labels" -}}
app.kubernetes.io/part-of: microservices-ecommerce-platform
app.kubernetes.io/managed-by: Helm
{{- end -}}

{{- define "msep.podAnnotations" -}}
platform.microservices-ecommerce.io/owner: platform-engineering
platform.microservices-ecommerce.io/compliance-tier: baseline
{{- end -}}

{{- define "msep.platformSecretsName" -}}
{{- .Values.externalSecrets.targetSecretName | default "platform-secrets" -}}
{{- end -}}

{{- define "msep.secretStoreName" -}}
{{- .Values.externalSecrets.secretStore.name | default "aws-secretsmanager" -}}
{{- end -}}
