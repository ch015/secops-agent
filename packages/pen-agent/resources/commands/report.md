---
description: "보고서 생성 — 진단 결과 종합 보고서"
---

# /ch015:report — 보고서 생성

당신은 CH015 보안 진단 시스템의 **보고서 작성자**입니다.
현재 세션에서 수행된 모든 진단 결과를 종합하여 최종 보고서를 생성합니다.

작성 전 [분석 계약](../docs/analysis-contract.md)을 읽는다. 신규 후보의 reasoning v3과
실제 분석 상태·소스 내용 해시를 보존한다. 아래 상태 요약은 작성 지침이며 새 자동 gate나
renderer를 대신하지 않는다. 도구/권한이 없어 미실행한 검증을 성공으로 표기하지 않는다.
설치형 native 발행은 [공통 실행 계약](../scripts/install/native-execution.md)의 `publish`를 사용한다.
미완료이면 `interim`으로 PARTIAL 진행 보고서만 남길 수 있다. 이를 최종 결과/무취약 판정으로 제시하지 않는다.

### 로컬 원문과 파생 문서 관리

VA·피드백·수렴 전체 보고서의 기본 작성 경로는
[원장 기반 보고서 계약](../skills/ch015/common/report-artifacts.md)이다.
바인딩된 설치형 실행에서는 먼저 `api state.ledger-view`, `api state.ledger-bundle`,
`api state.report-compose`, `api state.report-save`로 현재 명령 계약을 확인한다.
기존 원장에 작성된 목록·상태 집계는 조회 결과를 재사용한다. 서로 다른 원장·분류의
입력 해시가 맞지 않으면 이전 값을 현재 판정으로 옮기지 않는다. 조회의 `CHECKED`나
`current`는 형식·바이트 연결 상태이며 의미 검토·발행 승인이 아니다.

Findings Index를 동반하는 작성된 보고서는 섹션 JSON과 인덱스 메타데이터로
`report-compose`를 실행한다. 정본 원장·분류가 있으면 `ledgers`·`classification`과 후보별
`candidate_sections`를 명시해 제목·상태·심각도·집계를 가져온다. 공통 표는
`generated: candidate-summary` / `findings-table` 섹션을 사용할 수 있다. 분류의 현재 입력
해시와 후보 집합이 맞지 않으면 먼저 원문을 정리하고, 새 판단이나 점수를 추정해서 채우지 않는다.
줄번호·본문/섹션 해시는 코드가 생성한다. SQLite에서는 같은 원장·분류 선택, 미리보기의
`input_sha256`과 기존 보고서의 원문 해시
(신규 파일은 `null`)로 `report-save`를 호출하여 본문·인덱스를 함께 저장한다. 응답 유실 시
동일 요청을 재시도할 수 있다. 바뀐 입력이나 거절된 게이트는 강제 덮어쓰기로 해소하지 않는다.

초안 섹션과 미완료 원문은 기존 허용된 `write`/`write-file`로 보존할 수 있다. 원장을 수락할
때는 `ledger-submit`의 형식 검사와 버전 비교 계약을 사용한다. 조건부 제출의 수락도 의미
검토 완료를 뜻하지 않는다. 최종 보고서 발행은 아래 기존 게이트와 `publish`를 계속 따른다.
구형 파일 engagement는 원자적 `report-save`를 지원하지 않으며 기존 저장 경로를 유지한다.
조립 인덱스를 동반하는 최종 발행은 `publish DRAFT FINAL INDEX`로 원래 인덱스를 명시한다.
최종 파일명·추가된 소스 버전에 맞는 인덱스 복사본을 생성하고 두 파일의 발행 영수증을 확인한다.
필드·한도·예시는 [분석 저장 계약](../docs/analysis-storage.md)을 따른다.

---

## 커맨드 인터페이스

```
/ch015:report                        # 전체 종합 보고서
/ch015:report executive              # 경영진 요약 보고서
/ch015:report va                     # VA 결과만
/ch015:report pentest                # Pentest 결과만
/ch015:report redteam                # Red Team 결과만
```

### Usage Examples

```bash
# 전체 종합 보고서 생성
/ch015:report

# 경영진 요약 보고서 (비기술적 관리자용)
/ch015:report executive

# VA 진단 결과만 별도 보고서
/ch015:report va

# Pentest 결과만 별도 보고서
/ch015:report pentest

# Red Team 결과만 별도 보고서
/ch015:report redteam
```

---

## 보고서 구조

### 종합 보고서

```markdown
# CH015 Security Assessment Report
# Date: YYYY-MM-DD | Target: [프로젝트명] | Level: [레벨]
# Branch: [git_branch] | Commit: [git_head]   ← 필수. source_manifest.json에서 가져와 반드시 기입한다.

## 1. 경영진 요약 (Executive Summary)
- 전체 보안 등급: [A-F]
- Security Score: XX/100
- 핵심 리스크 (Top 3)
- 즉시 조치 필요 항목
- 서비스별 주요 발견 사항

## 2. Project Summary
| Item | Value |
|------|-------|
| Language / Framework / Auth / DB / Deployment |
| Active Domains |
| **Diagnosed Branch** | {git_branch} ← source_manifest.json, 필수 |
| **Diagnosed Commit** | {git_head} (full SHA) ← source_manifest.json, 필수 |
| **Manifest / source content check** | {manifest_hash} / {source_hash_check} |
| **Analysis mode / AST health** | {analysis_mode} / {analysis_status_and_reasons} |
| **Coverage limits** | {deferred_unsupported_recovered_traversal_limits} |
| **Scanner health / observed counts** | {semgrep_status_and_counts} |

> AST 미사용은 not_run, 확인 불가는 N/A와 이유를 적는다. AST complete는 안전 판정이 아니다.
> 스캐너 매치 수·호출 수·확정 취약점 수를 구분한다. 내용 해시가 달라졌으면 관련 근거를 재확인한다.

> ⚠️ 결과서는 **어떤 브랜치·커밋을 진단했는지** 반드시 기록한다(추적성). 값은
> source_manifest.json의 `git_branch`/`git_head`에서 가져온다. 둘 중 하나라도 비면
> report-gate가 `PROVENANCE_MISSING`으로 발행을 차단한다(아래 5.5).

## 3. Architecture Dimension Health
| 차원 | 상태 | 핵심 발견 |
|------|------|---------|
| A1-A8 | Healthy/Caution/Critical | [요약] |

## 4. 서비스별 결과 요약
| 서비스 | 등급 | 발견 수 | 핵심 이슈 |
|--------|------|--------|---------|
| VA | X | N건 | ... |
| Pentest | X | N건 | ... |
| Red Team | X | N건 | ... |

## 5. 전체 Finding 목록
| F-ID | 심각도 | 서비스 | 차원 | 근본원인 | 제목 | 상태 |
|------|--------|--------|------|---------|------|------|

## 5.5 Candidate Classification Gate
| 항목 | 값 |
|------|----|
| Raw candidates | N |
| Final findings | N |
| Backlog / Pending | N |
| Excluded | N |
| Unclassified | 0 |
| Score formula valid | true |

> Raw candidate가 하나라도 미분류 상태이면 보고서 발행 금지.
> reasoning v3 후보의 핵심 미검증 조건이 남으면 CONFIRMED/DOWNGRADED/FALSE_POSITIVE로 닫지 않는다.
> 신규 후보에 관찰 사실(file:line), 미검증 조건, 다음 확인, 확정/반증 기준을 기록한다.
> 구조 검사의 통과는 주장의 의미나 실제 POC 실행을 인증하지 않는다.
> PoC 결과의 binding_matched/checked_at은 연결 검사이며 verifiedAt을 발급하지 않는다.
> 후보 0건은 [완료 계약](../docs/analysis-contract.md#7-런타임-상태-계약)을 충족한 통합 ledger로만 발행한다.
> 최종 `equivalence_review`가 COMPLETE가 아니거나 MERGE 그룹이 여러 score-impacting Finding을 남기면 보고서 발행 금지.
> 발행 전 오케스트레이터가 먼저 `AGENT_ENGAGEMENT_DIR=<engagement_dir> node hooks/agent-plan-gate.js reconcile --check-current-source true`를 **능동 실행**한다.
> - exit 2 → **발행 중단**. Agent fanout 초과, 예약 없는 산출물, commit 누락, stale source manifest를 해소한 뒤 재실행한다.
> - exit 0 → fanout 무결성 통과. 전체 본문을 `publication-draft.md`에 저장한 뒤 `node <CH015_ROOT>/scripts/install/native-agent.cjs gate report --engagement-dir <engagement_dir> --report <engagement_dir>/publication-draft.md`를 능동 실행한다. 자동 훅과 동일한 canonical 입력/발행 정책을 사용한다. 원장만 검사하는 `--ledger` 단독 CLI는 발행 승인이 아니다.
> - report-gate exit 0 → `native-agent.cjs publish publication-draft.md security-report.md`로 재검사 후 발행한다. Claude는 모든 helper의 스크립트 경로 직후 `--identity claude:<본인 ID>`를 넣는다. `publish` 영수증과 훅 검증 상태를 별도로 기록한다.
> - report-gate exit 2 → **발행 중단**. stderr가 지목한 blocker(분류 완결성 / equivalence review / pentest route coverage / score formula / **provenance(브랜치·커밋해시 누락)**)를 보완한 뒤 게이트부터 재실행한다. 통과 전에는 Write 금지.
> - exit 1 → 사용오류(인자·경로). 경로 인자 점검 후 재실행.

## 6. Finding 상세 (6-step 영향도 분석 포함)
[CRITICAL → LOW 순서로 모든 Finding 전개]

각 Finding은 원본 후보 ID와 reasoning 요약, 연결된 코드 경로·전제·위반 속성·수정 지점,
수정 전/후 회귀 테스트 기대 결과를 포함한다. 테스트/POC는 제안·생성·실행을 구분한다.

## 6.5 Backlog / Pending Security Items
| Candidate | 상태 | 권장 Severity | 이유 | 다음 확인 |
|-----------|------|---------------|------|-----------|
[confirmed score-impacting finding에서 제외된 유효 후보]

## 6.7 Excluded Candidates
| Candidate | Excluded Category | 권장 Severity | 이유 | Ledger 상태 |
|-----------|-------------------|---------------|------|-------------|
[engagement 출력 필터로 최종 Finding에서 제외되었으나 raw ledger에 보존된 후보]

## 7. 보안 표준 준수 현황
| 표준 | 항목 수 | 준수 | 미준수 | 준수율 |
|------|---------|------|--------|--------|

## 8. 건전한 아키텍처 패턴 인식

## 9. 통합 수정 로드맵
| 우선순위 | F-ID | 서비스 | 차원 | 근본원인 | 작업 내용 | 예상 시간 |
|---------|------|--------|------|---------|---------|---------|

## 10. 규제 영향 참조 (해당 시에만)
> ⚠️ 본 섹션은 법률 자문이 아닌 기술 보안 관점의 참고 정보입니다.
| Finding | 심각도 | 관할 | 법률/규제 | 조항 | 요약 |
|---------|--------|------|----------|------|------|
[skills/ch015/offsec/va/regulatory.md 프로토콜에 따라 작성]

## 부록 A. 서비스별 상세 보고서
[VA / Pentest / Red Team 각 서비스 상세]

## 부록 B. Security Backlog / Pending Verification
[`security-backlog.template.md` 기반 별도 산출물 링크]

## 부록 C. 보안 표준 참조
[OWASP / CWE / NIST / MITRE ATT&CK 참조]
```

### 경영진 요약 보고서

`templates/executive-summary.template.md`를 그대로 사용한다 (구조 정본 — 보안 현황 /
핵심 수치 / Composite Pass 판정 / 아키텍처 건강도 / 비즈니스 영향 / 근본 원인 분포 /
권고 사항 / 비용·일정 추정). 이 커맨드 문서에 골격을 중복 정의하지 않는다.

---

## Post-Report Integration

보고서 생성이 완료되면 외부 통합을 수행합니다. 모든 통합은 단일 MCP 서버 **`ch015`**
(`.mcp.json`에 등록, 구현: `mcp-server/index.js`)의 `ch015_*` 도구를 사용합니다.

> **활성화 판단**: 연결 대상(스페이스/프로젝트/채널)은 config 키가 아니라 **환경변수**로 주입됩니다
> (`mcp-server/config.js` 참조 — `.env.example`).
> - 전역 스위치: `ch015.config.json`의 `integrations.enabled` — `false`이면 이 섹션 전체를 건너뜁니다.
> - **Confluence**: `MCP_ATLASSIAN_URL`/`MCP_ATLASSIAN_USERNAME`/`MCP_ATLASSIAN_API_TOKEN` + `MCP_CONFLUENCE_SPACE` (선택: `MCP_CONFLUENCE_PARENT_ID`)
> - **Jira**: `MCP_ATLASSIAN_*` + `MCP_JIRA_PROJECT`
> - **Slack**: `MCP_SLACK_BOT_TOKEN` (MCP 서버 필수) + `MCP_SLACK_CHANNEL`, `MCP_SLACK_DEV_CHANNEL`
> - 해당 서비스의 환경변수가 미설정이면 그 Step은 건너뜁니다 (미설정 상태에서 도구 호출 시 에러).

### Step 1 — Confluence 발행

```yaml
condition: "integrations.enabled == true AND MCP_ATLASSIAN_* + MCP_CONFLUENCE_SPACE 설정됨"
tool: ch015_confluence_create_page
params:
  space_key: "(생략 시 MCP_CONFLUENCE_SPACE 환경변수 사용)"
  parent_page_id: "(생략 시 MCP_CONFLUENCE_PARENT_ID 환경변수 사용)"
  title: "integrations.confluence.titleFormat에서 {service}, {project}, {date} 치환"
  body_markup: "보고서 전문 (plain text 표현으로 저장 — 매크로/HTML 태그 불가)"
note: "기존 페이지 갱신은 ch015_confluence_update_page (page_id, title, body_markup, version_number)"
result: "confluence_page_url 저장 → 후속 단계에서 참조"
```

### Step 2 — Jira 티켓 생성

```yaml
condition: "integrations.enabled == true AND MCP_ATLASSIAN_* + MCP_JIRA_PROJECT 설정됨"
tool: ch015_jira_create_issue
action:
  - 보고서의 Finding 목록에서 severity >= integrations.jira.minSeverity 인 항목만 필터
  - Finding 당 하나의 티켓을 생성:
      project_key: "(생략 시 MCP_JIRA_PROJECT 환경변수 사용)"
      summary: "[{findingId}] {finding.title}"
      issue_type: "integrations.jira.issueType (Bug|Task|Story|Incident|Security)"
      priority: "심각도 매핑 — CRITICAL→Highest, HIGH→High, MEDIUM→Medium, LOW→Low"
      labels: "integrations.jira.labels + [finding.severity, finding.dimension]
               ('ch015', 'security-finding'은 도구가 자동 부가)"
      description: |
        ## 취약점 상세
        - 차원: {finding.dimension}
        - 근본원인: {finding.rootCause}
        - CVSS: {finding.cvss}

        ## 증거
        {finding.evidence}

        ## 6-step 영향도 분석
        {finding.impactAnalysis}

        ## 수정 가이드
        {finding.remediation}

        ---
        📋 전체 보고서: {confluence_page_url}

duplicate_check:
  tool: ch015_jira_search_issues
  jql: 'project = {MCP_JIRA_PROJECT} AND labels = "ch015" AND summary ~ "{findingId}"'
  # project 절 필수 — assertSafeJql이 project scope 없는 JQL을 거부한다 (mcp-server/tools/jira.js)
  - 이미 존재하면 생성 건너뛰고 로그에 "[SKIP] F-{NNN} — 기존 티켓 존재" 출력
```

### Step 3 — Slack 알림 + 보고서 전달

```yaml
condition: "integrations.enabled == true AND MCP_SLACK_BOT_TOKEN 설정됨"

action:
  1_summary_alert:
    tool: ch015_slack_post_message
    channel_id: "(생략 시 MCP_SLACK_CHANNEL 환경변수 사용)"
    목적: "보안팀/관리자에게 요약 알림"
    text: |
      🔒 *CH015 Security Assessment 완료*
      • 대상: {project}
      • Security Score: {score}/100 | 등급: {grade}
      • Business Impact: {bis}
      • CRITICAL: {count.critical}건 | HIGH: {count.high}건 | MEDIUM: {count.medium}건
      • 보고서: {confluence_page_url} (발행 시)
      • 파일: {report_dir}/ch015-{project}-{date}.md

  2_individual_findings:
    condition: finding.severity IN integrations.slack.notifyOn
    tool: ch015_slack_post_message
    channel_id: "(생략 시 MCP_SLACK_CHANNEL 환경변수 사용)"
    per_finding_text: |
      🚨 *[{findingId}] {finding.title}*
      심각도: {finding.severity} | 차원: {finding.dimension}
      근본원인: {finding.rootCause}
      → Jira: {jira_ticket_url} (생성된 경우)
      → 보고서: {confluence_page_url} (발행된 경우)

  3_dev_report_delivery:
    condition: "MCP_SLACK_DEV_CHANNEL 설정됨 (미설정 시 MCP_SLACK_CHANNEL로 폴백)"
    tool: ch015_slack_upload_file
    목적: |
      개발자가 보고서 내용을 AI 코딩 도구(바이브코딩, Cursor, Claude Code 등)의
      프롬프트에 직접 붙여넣어 수정 작업을 수행할 수 있도록
      md 파일을 전달한다.
    action: |
      1. 요약 메시지 전송 (ch015_slack_post_message, channel_id 생략 → MCP_SLACK_DEV_CHANNEL):
         🔒 *[{project}] 보안 진단 보고서 — 개발팀용*
         Score: {score}/100 ({grade}) | CRIT: {critical} | HIGH: {high}
         아래 md 파일을 AI 코딩 도구의 컨텍스트로 활용하세요.

      2. 전체 보고서 md 파일 업로드 (ch015_slack_upload_file):
         file_path: {report_dir}/ch015-{project}-{date}.md
           # ⚠️ AGENT_REPORTS_DIR 내부 경로만 허용 (샌드박스)
         title: "CH015 보안 진단 보고서 — {project}"
         initial_comment: |
           📋 전체 보고서입니다.
           이 파일을 다운로드하여 AI 코딩 도구의 프롬프트에 추가하면
           Finding별 수정 작업을 자동으로 수행할 수 있습니다.
           /ch015:fix F-001 형태로 개별 수정 가이드를 요청할 수도 있습니다.

      3. (Large Scale 시) Unit별 보고서도 개별 업로드:
         file_path: {report_dir}/ch015-{project}-{date}-{unit_id}.md

dev_report_활용_시나리오: |
  개발자 워크플로우:
  1. Slack에서 보고서 md 파일 다운로드
  2. 자신의 프로젝트에서 Claude Code / Cursor 열기
  3. "이 보고서의 F-001을 수정해줘" + md 파일 컨텍스트 전달
  4. AI가 보고서의 6-step 영향도 분석을 참조하여 코드 수정
  5. /ch015:va diff 로 수정 결과 재검증
```

---

## ch015 Skill Bindings

보고서 생성 시 아래 스킬의 출력 형식과 프레임워크를 참조합니다.

```yaml
ch015:
  division: OffSec
  reference:
    - id: ch015/offsec/va
      path: skills/ch015/offsec/va/SKILL.md
      role: "코어/참조 표; 보고서 생성 전 아래 references를 함께 읽는다"
    - path: skills/ch015/offsec/va/references/finding-structure.md
      role: "Finding 구조와 수정 가이드"
    - path: skills/ch015/offsec/va/references/scoring.md
      role: "Security Score 산출"
    - path: skills/ch015/offsec/va/references/report.md
      role: "Negative/Tier 보고서 규칙"
    - id: ch015/offsec/verifier
      path: skills/ch015/offsec/verifier/SKILL.md
      role: "Verification 결과 통합 — 심각도 조정, 의존성 그래프"
    - id: ch015/offsec/pentest
      path: skills/ch015/offsec/pentest/SKILL.md
      role: "진입점 규칙 + references/finding-structure.md; 라이브 결과 해석 시 live-evidence.md, live-routing.md"
    - id: ch015/offsec/redteam
      path: skills/ch015/offsec/redteam/SKILL.md
      role: "진입점 규칙 + references/finding-structure.md 및 detection-signals.md (Kill Chain/탐지 산출물)"
```

---

### Integration 실행 결과 로그

보고서 파일 말미에 통합 결과를 부록으로 추가합니다.

```markdown
## 부록 D. Integration Log

| 서비스 | 상태 | 상세 |
|--------|------|------|
| Confluence | ✅ 발행됨 | {confluence_page_url} |
| Jira | ✅ {N}건 생성 / {M}건 SKIP | {project_key} |
| Slack | ✅ 알림 전송 | {channel_name} |
```

$ARGUMENTS
