/** Frozen wire vocabulary for existing records/consumers. No active domain classification here.
 * New domains use common runtime failure categories; detailed interpretation belongs to packages. */
export const legacyStages = ['assessment'] as const;
export const legacyCodes = ['EVIDENCE_REFERENCE_INVALID', 'BOUND_SIGNAL_REQUIRED', 'ASSESSMENT_INVALID', 'ASSESSMENT_JSON_INVALID', 'ASSESSMENT_SCHEMA_INVALID', 'ASSESSMENT_EVIDENCE_INVALID', 'ASSESSMENT_BENIGN_UNSUPPORTED', 'ASSESSMENT_DECISION_CONFLICT', 'ASSESSMENT_THREAT_UNSUPPORTED', 'ASSESSMENT_BOUND_SIGNAL_UNVERIFIED', 'SOC_SCOPE_REQUIRED', 'SOC_SCOPE_MISMATCH', 'INVALID_SOC_EVIDENCE'] as const;
const evidenceReasons = ['unavailable_reference', 'unknown_reference', 'request_not_evidence', 'mixed_references'] as const;
const schemaIssues = ['invalid_type', 'invalid_value', 'too_big', 'too_small', 'unrecognized_keys', 'invalid_union', 'invalid_format', 'custom'] as const;
const jsonReasons = ['empty_output', 'unescaped_control', 'invalid_escape', 'unexpected_end', 'trailing_content',
  'expected_property_name', 'expected_separator', 'non_json_text', 'invalid_syntax'] as const;
export interface LegacyDiagnosticFields {
  evidenceReason?: typeof evidenceReasons[number];
  schemaIssueCount?: number;
  schemaIssueCode?: typeof schemaIssues[number];
  jsonReason?: typeof jsonReasons[number];
  outputChars?: number;
  jsonOffset?: number;
  jsonLine?: number;
  jsonColumn?: number;
}
export function legacyDiagnosticDetails(item: Record<string, unknown>): LegacyDiagnosticFields {
  return {
    ...(item.stage === 'assessment' && item.errorCode === 'ASSESSMENT_SCHEMA_INVALID'
      && Number.isSafeInteger(item.schemaIssueCount) && (item.schemaIssueCount as number) > 0
      ? { schemaIssueCount: Math.min(item.schemaIssueCount as number, 1000) } : {}),
    ...(item.stage === 'assessment' && item.errorCode === 'ASSESSMENT_SCHEMA_INVALID'
      && (schemaIssues as readonly unknown[]).includes(item.schemaIssueCode)
      ? { schemaIssueCode: item.schemaIssueCode as LegacyDiagnosticFields['schemaIssueCode'] } : {}),
    ...(item.stage === 'assessment' && item.errorCode === 'ASSESSMENT_JSON_INVALID' ? {
      ...((jsonReasons as readonly unknown[]).includes(item.jsonReason) ? { jsonReason: item.jsonReason as LegacyDiagnosticFields['jsonReason'] } : {}),
      ...Object.fromEntries(['outputChars', 'jsonOffset', 'jsonLine', 'jsonColumn'].filter(key =>
        Number.isSafeInteger(item[key]) && (item[key] as number) >= (key === 'jsonLine' || key === 'jsonColumn' ? 1 : 0)
        && (item[key] as number) <= 32 * 1024 * 1024).map(key => [key, item[key]])),
    } : {}),
    ...(item.stage === 'assessment' && item.errorCode === 'ASSESSMENT_EVIDENCE_INVALID'
      && (evidenceReasons as readonly unknown[]).includes(item.evidenceReason)
      ? { evidenceReason: item.evidenceReason as LegacyDiagnosticFields['evidenceReason'] } : {}),
  };
}
