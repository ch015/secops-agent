# 실행별 분석 저장소

신규 실행은 타겟에 산출물을 만들지 않는다. 기본 저장 위치는 다음과 같다.

| 구분 | 기준 |
| --- | --- |
| Claude/Codex 실행 위치 | 호스트를 시작한 디렉터리. 타겟과 달라도 된다. |
| 점검 대상 | `--target`으로 지정한 디렉터리. 상대경로는 실행 위치 기준이며 생략하면 실행 위치를 사용한다. |
| 결과 저장 위치 | 기본 `~/.pentester/`. 실행 위치·대상 경로와 독립적으로 관리한다. |

예를 들어 `/work/session`에서 Claude를 실행하고 `--target ../app`을 지정하면
소스는 `/work/app`, 결과는 `~/.pentester/app/<실행>/report/`를 사용한다.
타겟으로 `cd`할 필요가 없다. 설치 런타임 경로는 이 세 경로와 별개다.

```text
~/.pentester/<타겟 레포명>/<UTC 날짜시간>_<커밋 축약값 또는 nogit>_<실행 UUID>/
  run.json
  engagement/state.db
  report/
```

`run.json`은 실행/타겟/저장 형식의 불변 위치 정보이며 `execution_dir`은 최초 생성 위치다.
바인딩 컨텍스트의 `execution_dir`은 해당 호스트 세션의 실행 위치다. 분석 상태의 기준은 SQLite다.
`CH015_STATE_HOME`으로 저장 루트를 지정할 수 있다. 이 변수는 native helper와 하위
프로세스에도 동일하게 전달한다. 소스와 저장 루트의 중첩은 허용하지 않는다.
새 실행의 Recon cache도 DB 논리 산출물이다. 바인딩 전 독립 cache CLI의 재사용 캐시는
기본 `~/.pentester/.cache/recon/`에 보관하며 명시적인 기존 cache 설정은 유지한다.
홈의 `.bindings/`는 native ID에 대해 대상과 실행 위치를 같은 실행에 연결한다. 바인딩 전 호스트 영수증은
`.sessions/`에 있고 바인딩 후 요청·컨텍스트·분석 기록은 실행 DB에 저장된다.
이미 바인딩된 역할은 최소 불변 bootstrap 영수증도 보존한다. DB 장애 시 이 영수증의 실행·역할·요청 해시를
검증해 소스 읽기를 계속할 수 있다. 취약점/분석 완료 상태는 이 영수증에 포함하지 않으며 봉인을 해제하지 않는다.

## 신규 실행과 재개

Claude/Codex를 시작한 위치에서 설치된 런타임의 helper를 실행한다. 아래 `RUNTIME`은 설치 위치를 뜻한다.

```sh
node RUNTIME/scripts/install/native-agent.cjs init /absolute/target
```

반환된 `engagement_dir`, `engagement_id`로 기존 prepare/bind 절차를 수행한다.
재개 시 같은 값을 사용한다. 최신 폴더를 추측하거나 새 실행으로 기존 상태를 초기화하지 않는다.
기존 `~/.ch015/` 결과와 바인딩은 명시적으로 재개할 수 있으며 자동 이동하지 않는다.
타겟 내부의 구형 파일 engagement는 기존 실행 방식으로 재개하거나 `import-legacy`로
외부 저장소에 가져온 뒤 실행 위치를 분리한다.
`harness/exec/runner.js --target ...`와 독립 AST 실행은 engagement를 생략하면 외부 실행을 만든다.
기존 파일 engagement를 명시하면 기존 reader/writer로 재개한다. 신규 실행에 구형
`.ch015-engagement-*` 디렉터리를 먼저 만들지 않는다.

## 산출물 읽기·쓰기

새 실행의 `engagement/` 아래 산출물 경로는 DB 레코드의 논리 경로다. 일반 `cat`,
파일 Write 또는 직접 SQL 대신 다음 helper를 사용한다. 역할·round·봉인 검사를 반복한다.

```sh
node RUNTIME/scripts/install/state-tool.cjs write 00_recon_result.yaml 'status: partial'
node RUNTIME/scripts/install/state-tool.cjs read 00_recon_result.yaml
node RUNTIME/scripts/install/state-tool.cjs list .
node RUNTIME/scripts/install/state-tool.cjs health
node RUNTIME/scripts/install/state-tool.cjs recover
```

`write`는 내용 인자를 생략하면 stdin을 받는다. Claude에서는 기존과 같이
`--identity claude:<실제 native ID>`를 명령 앞에 전달한다. `source-tool.cjs read`도
논리 산출물 경로를 읽을 수 있다. AST 결과의 `outputPath`/`indexPath`를 사용하고,
페이지 조회는 `lib/ch015/ast/query.js <engagement>/ast ...`를 사용한다.
`source-tool.cjs`의 상대경로는 바인딩된 타겟 기준, `state-tool.cjs`의 산출물 상대경로는
engagement 기준이다. 호스트의 일반 Read/Bash 도구는 자체 cwd 규칙을 따르므로
해당 도구에 소스나 산출물을 지정할 때는 반환된 절대경로를 사용한다.

### 원장 저장과 형식 진단

`state-tool.cjs write`, `write-file`, `read`는 `raw_findings_ledger*.yaml` 계열에
`validation`을 함께 반환한다. 저장 상태(`SAVED`/`RECOVERY_PENDING`/`UNSAVED`)와
형식 검사 결과(`CHECKED`/`ISSUES_FOUND`)는 별개다. 필수 필드가 빠지거나 YAML 구문이
잘못된 초안도 허용된 저장 경로에 원문 그대로 보존하며, 형식 오류 때문에 조용히 후보를
삭제하거나 자동으로 버전·판정·근거를 채우지 않는다. SQLite의 기존 revision 이력도 유지한다.

진단은 후보별 reasoning v3 계약, 누락·중복 ID, 잘못된 후보 구조와 모호한 후보 배열을
검사한다. 후보별 버전이 누락돼도 v3에 필요한 필드 오류를 함께 보여준다. 응답은 최대
20개 오류와 전체 오류 수·코드별 개수·후보 수·잘림 여부를 담는다. 한 후보의 중첩 필드가
잘못돼도 나머지 후보의 진단은 계속한다. 원문은 같은 `read` 응답의 `content`에 남는다.

`CHECKED`는 이 계약 검사의 완료만 뜻한다. 소스 근거의 실제 일치, 별도 검토 완료,
원장 간 관계, 전체 발행 요건은 평가하지 않으며 `assessment_verified`와
`publication_checked`는 항상 `false`다. 후보 0건도 분석 완료나 안전 판정이 아니다.
기존 보고서 게이트와 권한·봉인 검사는 유지한다. 일반 호스트 Write나 직접 라이브러리
저장에는 이 helper 응답이 추가되지 않는다.

내부 읽기 모델 `lib/ch015/ledger-document.js`는 원문·해시·원래 문서·후보별 원자료와
오류를 함께 제공한다. 기본 읽기는 구형 원장도 보존하며, helper는 현재 v3 기준의 진단을
추가한다. 구형 자료에 표시된 오류는 자동 마이그레이션이나 기존 판단의 변경을 뜻하지 않는다.

독립 verifier는 봉인 해제 전 다른 분석 결과·DB·복구 기록·report를 읽지 않는다.
DB 읽기 전용 연결은 역할별 열람 제한을 대신하지 않는다. 훅은 OS 격리를 보장하지 않는다.

### 원장의 조건부 제출

SQLite 실행에서는 `state-tool.cjs ledger-submit PATH JSON`으로 형식 검사를 통과한 원장만
현재 산출물에 저장할 수 있다. 제출 전에 초안을 별도 UTF-8 파일에 작성하고 기존 `read`의
`validation.source_sha256`을 `expected_sha256`으로 전달한다. 처음 만드는 경로에는 명시적으로
`null`을 쓴다. CLI 바인딩·역할·봉인 규칙은 기존과 같다.

```sh
node RUNTIME/scripts/install/state-tool.cjs ledger-submit 01_va_raw_findings_ledger-1st.yaml '{"input_file":"/absolute/ledger-draft.yaml","expected_sha256":null}'
```

입력은 심볼릭 링크가 아닌 일반 파일이며 최대 16 MiB다. 잘못된 UTF-8을 대체 문자로
바꿔 수락하지 않는다. 원장의 v3 reasoning 계약·후보 구조·ID 검사에 오류가 있으면
`status: REJECTED`와 제한된 진단을 반환하고 종료 코드 2로 끝난다. 기존 산출물과 입력 초안은
유지한다. 잘못된 후보를 제외해 나머지만 자동으로 제출하지 않는다.

원문 해시 비교와 저장은 한 SQLite 트랜잭션이다. 읽은 뒤 다른 작성자가 현재 내용을
변경했다면 `ARTIFACT_VERSION_CONFLICT`로 거절한다. 새 원문을 읽고 변경 내용을 검토한 뒤
다시 제출한다. 저장 성공은 `SAVED`, `submission_status: STRUCTURE_ACCEPTED`, 새 원문 해시와
DB `revision`을 반환한다. 기존 원문과 변경 이력도 보존한다.

`STRUCTURE_ACCEPTED`의 범위는 `ledger-reasoning-contract-only`다. 의미 검토·독립 검증·발행
승인을 뜻하지 않으며 `assessment_verified`와 `publication_checked`는 계속 `false`다.
기존 `write`/`write-file`은 미완료 초안 보존용 동작을 유지한다. 이 명령을 추가했다고 모든
쓰기 경로가 조건부 제출로 전환되거나 DB가 의미 검토 완료 상태를 보증하는 것은 아니다.

DB에 즉시 커밋할 수 없으면 실패하며, 이 제출은 복구 큐나 현재 문서 overlay에 넣지 않는다.
호출자가 보유한 입력 파일을 유지해 저장되지 않은 제안을 현재 정본으로 노출하지 않는다.
원자적 비교·저장을 제공하지 못하는 구형 파일 engagement는 이 명령을 거절한다. 기존 파일
읽기·쓰기와 일반 저장의 복구 기능은 유지한다.

### 원장 기반 후보 목록과 현황 조회

`state-tool.cjs ledger-view PATH [JSON]`은 허용된 원장 한 개에서 후보 목록·상태·심각도
집계와 형식 오류 현황을 만든다. 원장과 revision 이력을 수정하거나 별도 index/report를
저장하지 않는다. SQLite 논리 산출물과 기존 파일 engagement에 같은 명령을 사용하며,
기존 바인딩·역할·봉인 검사를 통과해야 한다. Claude에서는 위의 `--identity`도 전달한다.
열람 거절 등 기존 훅의 접근 감사 기록은 계속 남는다.

```sh
node RUNTIME/scripts/install/state-tool.cjs ledger-view 01_va_raw_findings_ledger-1st.yaml '{"limit":20}'
node RUNTIME/scripts/install/state-tool.cjs ledger-view 01_va_raw_findings_ledger-1st.yaml '{"format":"markdown","limit":20}'
```

기본 형식은 JSON이며 `entries`에 후보 메타데이터가 담긴다. Markdown 형식은 JSON 응답의
`content`에 표시용 표를 담는다. 두 형식 모두 `source_sha256`, `counts`, `validation`,
`page`를 반환한다. 기본 페이지 크기는 50개, 최대 100개이며 집계는 페이지와 관계없이
원장의 모든 보존 항목을 대상으로 한다. 다음 페이지는 `offset`에 응답의 `page.next_offset`을,
`source_sha256`에 첫 응답의 해시를 전달한다. 원문이 바뀌면 `LEDGER_VIEW_STALE`로 거절하므로
새 첫 페이지에서 다시 시작한다. 부분 페이지를 전체 후보 목록으로 해석하지 않는다.

작성된 상태·심각도를 집계할 뿐 검증·점수 산정은 하지 않는다. 중복 ID와 잘못된 항목도
보존하여 집계하고, 누락·사용 불가·알 수 없는 값은 별도 표시한다. 모호하거나 읽지 못한
후보 배열은 `collection_complete: false`로 표시한다. 표시 문자열은 500자까지 보이며
잘린 필드는 `truncated_fields`에 남긴다. 전체 원문은 기존 `read`로 확인한다.

이 조회는 보고서 줄번호·점수·검토 완료 근거가 필요한 정식 Findings Index를 대체하지 않는다.
`assessment_verified`와 `publication_checked`는 항상 `false`다. 원장 자체의
`CONFIRMED`도 여기서는 작성된 값이며, 후보 0건은 진단 완료나 안전 판정이 아니다.

### 여러 원장·분류의 관계와 검토 부록

`state-tool.cjs ledger-bundle JSON`은 명시한 원장과 선택적 분류 문서를 함께 읽는다.
최신 파일을 추측하거나 ID가 같은 두 기록을 합치지 않는다. 모든 입력의 기존 열람·봉인
검사를 먼저 통과한 뒤 내용을 읽는다. 경로는 engagement 상대경로이며 중복·상위 경로·절대경로를
허용하지 않는다. 원장 1~16개와 분류 문서 1개, 합계 16 MiB·1,000개 보존 항목·10,000개
근거/검토 참조까지 처리한다. 한도를 넘으면 일부만 완성된 결과처럼 반환하지 않고 오류를 낸다.

```sh
node RUNTIME/scripts/install/state-tool.cjs ledger-bundle '{"ledgers":["01_va_raw_findings_ledger-1st.yaml"],"classification":"06c_convergence_classification.yaml"}'
node RUNTIME/scripts/install/state-tool.cjs ledger-bundle '{"ledgers":["01_va_raw_findings_ledger-1st.yaml"],"classification":"06c_convergence_classification.yaml","format":"markdown"}'
```

JSON 형식의 `records`는 원장과 분류 항목을 각각 보존하고 입력 파일·원문 해시·배열 내 위치를
붙인다. `classification_links`는 ID의 유일성과 기존 `assessmentDigest` 계약의
`reviewed_input_digest`를 확인해 `current`/`stale`/`unbound`/`ambiguous` 등을 구분한다.
분류가 없는 원장 항목, 원장이 없는 분류, 다른 파일의 중복 ID도 표시한다.
`current`는 참조한 버전의 해시가 맞는다는 뜻이며 판정의 정확성이나 검토 완료가 아니다.

`fact_references`는 현재·과거 reasoning 각각의 `observed_facts` 안에서만 인덱스를 연결한다.
`fold_links`는 같은 종류(원장 또는 분류)의 후보 ID/최종 ID를 참조하며 누락·모호성·자기 참조·순환을
표시한다. `review_links`는 기록된 검토의 증거 해시와 수집자·검토자 ID의 차이를 표시한다.
검토자 신원을 인증하거나 실제 독립 수행을 확인하지 않으며, 이의 기록까지 포함한 최신성은
검사하지 않아 `input_currency: not_checked`로 남긴다. 기존 발행 검증을 대체하지 않는다.

`relationships`는 구조적 관계 오류의 전체 수·코드별 집계와 최대 50개 상세를 반환한다.
입력별 `validation`도 별도로 확인한다. 관계 오류가 없어도 입력 형식이나 의미 검증이
완료됐다는 뜻은 아니다. 비정상 순환·과도한 중첩은 참조 검사 오류로 남기며 무시하지 않는다.

Markdown 형식은 `content`에 **검토 부록**, `index`에 각 보존 항목의 정확한 1-based 줄 범위와
본문 `report_sha256`을 반환한다. 인덱스의 종류는 `ch015-review-appendix-index`다.
본문을 수정하면 기존 줄번호·해시는 재사용하지 않는다. 부록에는 기록된 값과 연결 상태만
담으며 정식 Findings Index·최종 보고서나 점수를 생성했다고 표시하지 않는다.

`bundle_sha256`은 순서를 포함한 입력 경로·종류·원문 해시의 묶음에 연결된다. 같은 묶음으로
다시 조회하려면 이 값을 옵션으로 전달한다. 파일 선택이나 내용이 바뀌면
`LEDGER_BUNDLE_STALE`로 거절한다. 이것은 각각 읽은 버전의 표시이며 여러 파일이 같은 시점에
작성됐다는 보장은 아니다. 조회는 원장·분류·보고서를 저장하거나 판정을 바꾸지 않는다.
기존 접근 감사 기록은 유지하며 `assessment_verified`·`publication_checked`는 항상 `false`다.

### Lead 수렴 판단 조립·검사

Lead/CISO의 `state.convergence-prepare`는 작성된 판단을 전체 v3 classification으로 확장하고
raw 검토 해시와 **실제 병합 결과**의 equivalence 해시를 계산한다. 현재 canonical 원장,
모든 라운드의 이의, 선택된 pentest plan과 존재하는 source manifest를 함께 검사한다.
Lead는 원인을 다시 분석할 필요가 있는 판단과 근거를 작성하며, 도구는 저장 형식을 조립한다.
원장과 이전 이의는 수정하지 않는다.

작성 문서는 `06c_convergence_decisions.yaml`처럼 canonical classification과 다른 이름을 쓴다.
`final_classification`에는 선택된 원장의 모든 candidate_id를 한 번씩 넣는다. 바뀌지 않은
reasoning/evidence/상태 필드는 생략할 수 있고, 변경한 필드는 기존 병합·반증 보존 규칙을 따른다.
아래는 **후보가 C-001 한 건인 경우에만** 해당하는 작성 형식 예시다. 상태·심각도·점수·동등성
판단은 실제 검토 결과를 사용하며 예시를 진단 결과로 복사하지 않는다.

```yaml
summary:
  security_score: 99
final_classification:
  - candidate_id: C-001
    final_status: DOWNGRADED
    final_severity: LOW
    downgrade_reason: "검토한 영향 범위와 하향 근거를 기록한다."
equivalence_review:
  status: COMPLETE
  method: ["검토한 원인·공격 경로·수정 단위를 구체적으로 기록한다."]
  groups: []
  unresolved: []
```

먼저 `native-agent.cjs api state.convergence-prepare`를 조회하고 반환된 `argv_prefix`를 사용한다.
다음 예시의 RUNTIME과 해시는 실제 반환값으로 바꾼다. Claude에서는 helper 직후 바인딩된
`--identity claude:<ID>`도 전달한다.

```sh
node RUNTIME/scripts/install/state-tool.cjs convergence-prepare '{"decisions":"06c_convergence_decisions.yaml"}'
node RUNTIME/scripts/install/state-tool.cjs convergence-prepare '{"decisions":"06c_convergence_decisions.yaml","save":true,"input_sha256":"<preview input_sha256>","expected_sha256":null}'
```

첫 호출은 읽기 전용 preview다. 저장 시에는 preview의 `input_sha256`와 `expected_sha256`를
모두 전달한다. 신규 생성만 null이고, 기존 분류가 있으면 반환된 실제 해시를 전달한다.
SQLite 저장은 읽은 입력과 출력의 현재 해시를 조건으로 `06c_convergence_classification.yaml`만
원자적으로 갱신한다. 파일 기반 실행은 preview만 지원한다. 최종 발행은 입력 집합을 다시 선택해
검증하므로, preview 이후 새로 생성된 이의 파일도 발행 단계에서 빠지지 않는다.

반환 `checks.scope: artifact-contracts-only`는 구조·병합·증거 보완 계약 검사 범위를 뜻한다.
`PREPARED_WITH_ISSUES`와 `SAVED_WITH_ISSUES`는 **exit 2**다. 후자는 작업물이 저장되었다는 뜻이며
`checks.errors`와 `evidence_followup`의 미완료 작업을 해결해야 한다. 이의 0건이나 저장 성공을
수렴 완료로 해석하지 않는다. source/fanout/독립성/최종 보고서 게이트는 별도로 적용한다.
`assessment_verified`, `source_verified`, `publication_checked`, `phase_completed`는 항상 false다.

새 수집 시도나 실제 reviewer 기록이 작성돼 있을 때만 누락된 digest를 계산한다. collector,
reviewer, 관찰, 판정, COMPLETE/KEEP은 생성하지 않는다. 과거 기록 변경이나 stale한 검토 해시는
거절하며 자동으로 다시 연결하지 않는다. 미연결 finding_id/합성 ID도 임의 candidate_id로 변환하지
않는다. 작성 역할과 해당 오류를 해결한 뒤 재검토한 결정만 반영한다. 같은 입력의 반복 검사나
해시 생성용 임시 스크립트 작성은 기본 작업 흐름이 아니다.

### 작성된 보고서와 Findings Index 조립·대조

`state-tool.cjs report-compose JSON`은 작성된 Markdown 섹션과 Findings Index 초안을
명시적으로 읽고, 본문과 인덱스의 줄 범위를 함께 계산한다. 새로운 판단·점수·심각도·후보를
만들지 않는다. 합쳐진 본문과 YAML은 응답으로 반환하며 자동 저장·발행하지 않는다.
파일/SQLite 실행 모두 기존 열람·봉인 검사를 적용한다.
VA·피드백·수렴 전체 보고서는 [공통 작성 계약](../skills/ch015/common/report-artifacts.md)에 따라
원장 기반 조립을 기본으로 사용한다. 조립·저장·대조 도구는 별도의 처리 계측 로그를 남기며,
이 로그는 진단 결과나 발행 승인이 아니다.

섹션 파일은 다음 JSON 형식이다. `key`는 중복되지 않아야 하며 `content`는 LF 또는 CRLF로
끝나는 작성된 Markdown이다. 섹션 내용은 그대로 두고 섹션 사이에 빈 줄 하나를 넣는다.

```json
{
  "schema_version": 1,
  "sections": [
    {"key": "summary", "content": "# 검토 보고서\n작성된 요약.\n"},
    {"key": "candidate-C1", "content": "## C-1\n작성된 관측과 미확인 조건.\n"}
  ]
}
```

인덱스는 [Findings Index 템플릿](../templates/findings-index.template.yaml)의 기존 메타데이터와
`summary`, `candidate_summary`, `findings`, `candidate_refs`, `pending_verification`을 유지한다.
비어 있는 배열도 명시한다. 각 finding, candidate ref, pending 항목에 작성된 섹션의
`report_section` 키를 넣는다. 같은 후보를 여러 표에서 참조할 수 있으며 pending 항목은
같은 finding의 서로 다른 확인 조건을 각각 유지한다.

```yaml
candidate_refs:
  - candidate_id: C-1
    status: BACKLOG
    report_section: candidate-C1
```

```sh
node RUNTIME/scripts/install/state-tool.cjs report-compose '{"sections":"01_va_report_sections-1st.json","index":"01_va_findings_index-1st.yaml"}'
```

응답의 `report`와 `index`는 각각 `file`, `content`, `source_sha256`을 담는다. 보고서 이름은
인덱스에 작성된 `source_report`이며 engagement 상대 Markdown 경로여야 한다. 각 참조의
`report_line_start/end`는 1-based inclusive이고 `report_section_sha256`은 줄바꿈까지 포함한
원래 섹션 바이트에 연결된다. 인덱스의 `report_binding`에는 보고서 해시와 두 입력의
경로·해시가 들어간다. 이전 응답의 `input_sha256`을 옵션으로 주면 입력 선택이나 바이트가
바뀌었을 때 `REPORT_COMPOSE_STALE`로 거절한다.

원장 옵션이 없는 위 형식에서는 메타데이터의 점수·집계·`publish_allowed` 등을 **작성된 주장**으로 유지하며 검사·승인하지
않는다. `metadata_verification: not_performed`, `assessment_verified: false`,
`publication_checked: false`를 확인한다. 원장에서 최종 판단·요약 점수를 자동 추론하는 기능이
아니며, 필수 참조를 찾지 못하면 줄번호를 추측하지 않고 전체 조립을 거절한다. 입력 및 출력
합계는 각각 16 MiB, 섹션과 인덱스 참조는 각각 1,000개까지다. 조립 후 저장에도 기존 쓰기·보고서
게이트를 적용하고 최종 발행에는 아래 `publish`를 사용한다.

### 원장·분류에서 보고서 공통 항목 생성

같은 제목·상태·심각도·후보 집계를 다시 작성하지 않으려면 `report-compose`에 `ledgers`와
필요한 경우 `classification`을 명시한다. 선택한 파일은 모두 기존 열람·봉인 검사를 통과해야
하며 섹션·인덱스와 함께 `input_sha256`에 포함된다. SQLite에서는 같은 읽기 snapshot을 쓴다.

```json
{
  "sections": "publication-sections.json",
  "index": "publication-findings-index.yaml",
  "ledgers": ["01_va_raw_findings_ledger-1st.yaml"],
  "classification": "06c_convergence_classification.yaml"
}
```

인덱스 초안에는 `engagement_id`, `phase`, `round`, `generated_at`, `source_report`,
`pentest_plan`과 **모든 후보**의 `candidate_sections`를 작성한다. 병합·보류·제외 후보도
빼지 않는다. 후보가 없으면 `{}`를 명시한다. 나머지 공통 요약·참조 배열은 코드가 생성한다.
기존 초안에 같은 필드가 있으면 원장 기반 값으로 대체하며 SQLite 저장 이력에는 이전 초안이 남는다.

```yaml
candidate_sections:
  AUTH-001: finding-auth
  CONFIG-001: folded-config
```

원장 후보는 v3 추론 구조 검사를 통과해야 한다. ID 중복, 빠진 후보, 오래된
`reviewed_input_digest`, 미해결 추론 변경은 거절한다. 분류를 선택하면 정확히 같은 후보 집합을
다뤄야 한다. 관점별 심각도를 평균내거나 높은 값으로 합치지 않고 기록된 최종 분류를 사용한다.
`status`와 `final_status` 같은 별칭 때문에 기존 발행 게이트와 해석이 달라지면 거절하므로
분류에는 `final_status`, `final_severity`를 명시한다. 분류 자체가 없으면 원장에 기록된 값을 쓴다.

`findings`에는 기록된 `CONFIRMED`/`DOWNGRADED` 후보를, `candidate_refs`에는 모든 후보를
포함한다. 병합 대상은 선택한 후보로 유일하게 연결돼야 하며 순환은 거절한다. `finding_count`는
이 findings의 기록된 심각도별 건수이고 점수 계산용 가중치 집계가 아니다. 누락된 tier·차원·심각도는
미상으로 남긴다. 점수는 분류 또는 단일 원장의 숫자 기록만 가져오며 없으면 `null`이다.
여러 원장의 점수를 합산하지 않고, 빈 후보 목록만 보고 100점을 만들지 않는다.
증거 미검증 비율은 추론하지 않으므로 `unverified_ratio: null`이다.

표시용 CVSS·`evidence_class`(또는 `evidence.class`)는 기록된 값을 가져온다.
`affected_instance_count`는 기존 `affected_instance(s)` 기록의 개수이며 없으면 `null`이다.
하나의 후보에 여러 미확인 조건이 있으면 원장/분류 후보의 `pending_verification` 아래
`PENTEST`, `REDTEAM`, `EXTERNAL` 배열에 보존한다. 각 항목의 필드는 `control`, `claim`,
`unverifiable_reason`, `required_access`이며 문자열 또는 `null`이다. 후보 ID·본문 줄번호는
조립기가 연결한다. 이 필드는 분류의 입력 digest에 포함되므로 조건이 바뀌면 재검토해야 한다.
명시한 해당 배열이 없거나 비어 있으면 기존 `PENDING_*` 상태의 단일 조건을 가져온다.
이 데이터 연결은 추가 검증을 자동 실행하거나 새 검증 범위를 승인하지 않는다.

본문의 공통 표도 같은 데이터에서 생성할 수 있다. 아래 섹션은 `content`와 함께 사용할 수 없다.
상세 설명·근거·미확인 조건은 작성자가 별도 섹션에 남긴다. 생성되는 표는 기록된 주장이다.

```json
{"schema_version":1,"sections":[
  {"key":"counts","generated":"candidate-summary"},
  {"key":"findings","generated":"findings-table"},
  {"key":"finding-auth","content":"## AUTH-001\n작성된 판단 근거.\n"},
  {"key":"folded-config","content":"## CONFIG-001\n작성된 병합 근거.\n"}
]}
```

응답의 `metadata_verification: derived_from_bound_records`는 기록에서 필드를 가져왔다는
뜻이며 증거의 진위·독립 검토 완료·발행 승인이 아니다. `assessment_verified`와
`publication_checked`는 `false`, 생성된 `candidate_summary.publish_allowed`도 `false`다.
단일 원장은 `raw_ledger`, 여러 원장은 `raw_ledgers`로 명시하고 `ledger_binding.inputs`에
경로·종류·해시를 남긴다. 원장은 1..13개, 분류는 최대 1개이고 모든 입력 경로는 달라야 한다.
입출력 16 MiB 및 섹션·후보·인덱스 참조 각 1,000개 한도도 적용한다.

`report-save`에는 미리보기와 **같은** `ledgers`·`classification`을 함께 전달한다. 저장 직전
입력 변경과 재시도 시 원장·분류 변경도 거절한다. 새 인덱스로 다시 조립할 때 이 선택을 생략하면
거절한다. 최종 `publish DRAFT FINAL INDEX`와 발행본 내보내기는 이 연결이 실제 발행 게이트의
원장·분류 집합 및 해시와 일치하는지 대조한다. `report-check`만으로는 이 상류 대조나
서술 내용의 의미 검증을 수행하지 않는다.

저장된 본문과 인덱스의 바이트 연결은 다음과 같이 다시 검사한다.

```sh
node RUNTIME/scripts/install/state-tool.cjs report-check '{"report":"01_va_result-1st.md","index":"01_va_findings_index-1st.yaml"}'
```

보고서 경로·전체 해시와 각 참조의 범위·섹션 해시를 비교한다. 일치하면 `CONSISTENT`,
불일치하면 `ISSUES_FOUND`와 종료 코드 2를 반환한다. 진단은 전체 오류 수와 최대 20개
필드 위치로 제한하며 보고서 원문은 포함하지 않는다. 구형 인덱스에 binding이 없으면
미확인으로 남기며 해시나 줄번호를 자동 보완하지 않는다. 기존 구형 reader의 동작은 유지한다.
이 대조는 두 문서의 일치 검사이며 상류 원장의 최신성·주장의 정확성·검토 완료는 확인하지
않는다(`upstream_currency: not_checked`). 후속 소비자가 이 선택적 대조를 실행하도록 전부
전환된 상태는 아니며 기존 발행 게이트를 대신하지 않는다.
같은 줄 범위는 한 번만 해시 계산한다. 서로 다른 범위의 누적 검사 바이트가 64 MiB를
넘으면 `REPORT_CHECK_LIMIT`로 중단하며 일부 검사만으로 일치 결과를 반환하지 않는다.

### 보고서·인덱스의 조건부 동시 저장

SQLite 실행의 `state-tool.cjs report-save JSON`은 `report-compose`에서 확인한 본문과
인덱스, 재시도용 저장 기록을 한 트랜잭션으로 저장한다. 모델이 생성된 본문을 다시 복사하거나
두 문서를 순서대로 따로 저장할 필요가 없다. 입력은 다음과 같다.

```json
{
  "sections": "01_va_report_sections-1st.json",
  "index": "01_va_findings_index-1st.yaml",
  "input_sha256": "<report-compose 응답의 64자리 해시>",
  "expected_report_sha256": null
}
```

`expected_report_sha256`은 최초 생성에만 `null`이며, 기존 본문 교체에는 읽었던 본문의 해시를
사용한다. 미리보기 이후 입력이 바뀌거나, 저장 직전에 입력·출력 버전이 달라지면 실패한다.
기존 본문·인덱스·원문 이력은 유지한다. 저장 중 두 번째 문서에서 오류가 나도 첫 번째 문서를
포함해 해당 트랜잭션 전체를 롤백한다. 복구 큐에 부분 묶음을 남기지 않는다.

`SAVED` 응답은 `outputs`의 논리 경로·해시·새 revision, `receipt`, `already_saved`를 반환한다.
저장 기록은 `report-compositions/<요청 해시>.json`에 입력·출력 해시와 요청을 보존한다.
같은 요청을 다시 보내면 저장된 본문·인덱스와 원래 섹션이 여전히 일치하는지 확인하고,
`already_saved: true`로 반환하며 새 revision을 만들지 않는다. 응답이 유실돼도 동일 요청으로
확인할 수 있다. 어느 문서든 바뀌었거나 저장 기록이 손상됐다면 자동 복구·덮어쓰기하지 않는다.

모든 입력 열람과 출력 쓰기에 기존 역할·봉인·보고서 게이트를 적용한다. 재시도도 현재
보고서 쓰기 게이트를 다시 통과해야 한다. 훅 검사는 DB 트랜잭션 전에 실행하고 입력·출력
바이트의 버전 비교를 커밋 안에서 반복한다. 게이트가 참조하는 모든 진단 상태를 그 트랜잭션에
포함한 것은 아니므로 최종 발행의 독립적인 재검증을 계속 수행한다. `SAVED`는 발행 허가나
진단 완료가 아니며 두 assurance 필드는 계속 `false`다.

SQLite의 보고서 조립 입력과 본문·인덱스 대조 입력은 하나의 읽기 snapshot으로 가져온다.
동시 저장의 이전 본문과 이후 인덱스를 섞어서 읽지 않는다. 구형 파일 engagement는
`report-save`를 거절하며 기존 파일 저장과 읽기 전용 조립·대조를 유지한다. 설치본과 진행 중인
실행을 이 명령 추가만으로 전환하지 않는다.

### 최종 보고서 게시

최종 보고서는 `native-agent.cjs publish DRAFT FINAL [INDEX]`로 검증한 뒤 `report/`에 게시한다.
부분 보고서도 같은 폴더에 생성한다. `AGENT_REPORTS_DIR`는 바인딩한 실행의 report 경로다.
MCP 업로드 서버를 사용할 때 해당 환경으로 시작해야 하며, 이미 실행 중인 서버의 범위가
다른 실행으로 자동 변경됐다고 가정하지 않는다.

조립된 Findings Index가 있으면 engagement의 인덱스 basename을 `INDEX`로 명시한다.
발행 전 초안 본문·인덱스의 경로·해시·줄 범위를 확인한다. 최종 본문에는 기존과 같이
소스 버전을 덧붙이며, 인덱스의 복사본은 최종 파일명·본문 해시에 연결한다. 작성된 메타데이터와
섹션 줄번호는 유지한다. 초안 본문·원래 인덱스는 수정하지 않는다.

```sh
node RUNTIME/scripts/install/native-agent.cjs publish publication-draft.md security-report.md publication-findings-index.yaml
node RUNTIME/scripts/install/state-tool.cjs report-check '{"report":"security-report.md","index":"security-report.findings-index.yaml","published":true}'
```

위 발행은 `report/security-report.md`와 `report/security-report.findings-index.yaml`을 생성하고,
`PUBLISHED` 응답에 두 경로와 영수증 경로를 반환한다. 영수증은 두 파일의 해시를 함께 기록한다.
`published: true` 대조는 바인딩된 report 디렉터리의 일반 파일 basename만 허용하며 기존 열람·봉인
검사를 적용한다. 이 대조의 `CONSISTENT`도 의미 검토나 발행 영수증의 승인을 대신하지 않는다.

보고서 디렉터리의 두 파일은 filesystem 전체 원자적 커밋이 아니다. 모든 출력 뒤에 영속
발행 영수증을 기록해야 `PUBLISHED`를 반환한다. 중간 실패로 일부 파일만 생긴 경우 완료로
해석하지 않는다. 동일 입력으로 재시도하면 같은 바이트를 재사용하고, 다른 기존 내용은 보존한
채 새 최종 파일명을 요구한다. SQLite 영수증 쓰기는 복구 큐로 넘어간 작업을 완료로 표시하지
않는다. 로컬 결과 내보내기도 영수증의 인덱스가 누락·변경됐으면 완료 상태를 이어받지 않는다.

인덱스가 없는 기존 보고서는 기존 두 인자 발행 경로를 유지한다. 이 기능은 작성된 메타데이터의
의미상 정확성을 새로 인증하지 않으며 기존 최종 발행 게이트를 계속 통과해야 한다.

## 로컬 처리 시간과 반환된 사용량 조회

바인딩된 CISO/Lead는 `api state.metrics`의 실제 명령을 확인하고 다음을 실행한다.
Claude에서는 반환된 명령의 본인 `--identity`를 유지한다.

```sh
node RUNTIME/scripts/install/state-tool.cjs metrics
```

`report-compose`, `report-save`, `report-check`는 단조 시계로 입력 파싱·열람 검사·읽기·
조립/대조·쓰기 게이트·저장 트랜잭션 시간을 측정한다. 결과의 `operation_metrics`와
`report_operations.jsonl`에 작업 ID, 바인딩된 phase, 상태·단계·오류 코드·이미 저장된 재시도
여부를 기록한다. 원문·소스 경로·후보 ID·오류 문장은 계측 로그에 넣지 않는다. 바인딩 phase는
호출자의 기록이며, 도구가 파일명에서 실제 분석 단계를 추론해 보정하지 않는다.
CLI 시작·바인딩 로딩·계측 저장·모델 사고 시간은 이 로컬 처리 시간에 포함되지 않는다.

`state.metrics`는 읽기 전용 집계다. 단계/명령별 처리 시간 합계·최대·오류·문제·쓰기 재시도를
보여 주며, 중복 operation ID는 한 번만 세고 잘못된 로그 개수는 별도로 표시한다.
호출 시간 합계를 전체 진단의 경과 시간으로 표시하지 않는다. 로그는 8 MiB·20,000건,
broker 요청 메타데이터는 1,000개·16 MiB까지 읽는다. 한도 초과는 일부 결과를 완전한
집계로 제시하는 대신 명시적인 오류를 반환한다. 과거 실행에 계측이 없으면 새로 추정하지 않는다.

자식의 실제 결과 영수증에 기록된 `input_tokens`, `output_tokens`, `cache_read_input_tokens`,
`cache_creation_input_tokens`, `cost_usd`를 전체 및 기록된 phase별로 집계한다. 각 값은
`reported_sum`, `reported_records`, `unknown_records`로 구분하고 관측이 없으면 합계는
`null`이다. 결과가 없는 요청은 `unresolved_records`에 별도로 남긴다. 이 집계에는 루트 세션
사용량이 포함되지 않으며 구독 한도나 예산 청구액을 뜻하지 않는다. 캐시 포함 여부는 호스트가
실제로 알려 준 `input_tokens_includes_cache`만 쓰고 캐시 수치를 입력 토큰에 더하지 않는다.

시작·완료 기록이 있는 자식의 구간은 겹치는 시간을 한 번만 세어
`recorded_interval_union_ms`로 표시한다. 분석·도구·대기·결과 전달 시간이 섞여 있으므로
`analysis_duration_ms`와 `approval_wait_ms`는 `null`이다. 실패 구분도 `record-result`의
명시적 `failure_kind`만 사용하며 일반적인 중단에서 provider policy 실패를 추론하지 않는다.
계측은 예산을 청구하거나 작업을 실행·재시도하거나 독립 검토를 생략하지 않는다.

계측 기록은 결과 저장과 별도다. 기록 실패 시 원래 작업의 성공/실패를 유지하고
`recording: unavailable` 또는 복구 큐에만 남은 경우 `recovery_pending`을 반환한다.
계측 실패만으로 성공한 보고서를 다시 작성하지 않는다. 거절된 명령은 기존 nonzero 종료와
원래 오류를 유지하며 stderr의 `[CH015][METRICS]`에 해당 계측 결과를 덧붙인다.

## 스냅샷과 diff

Lead는 `state-tool.cjs snapshot`으로 현재 소스의 실제 바이트를 저장하고 snapshot ID를 받는다.
scope 옵션은 JSON 인자로 전달한다. agent-plan init과 AST도 분석 입력을 저장한다.
AST의 반환 `source_snapshot_id`는 파서에 실제 투입한 파일을 가리킨다.
소스 목록 snapshot은 수집한 파일 집합이며 프로젝트가 수집 중 변경되지 않았다는 별도 보장은 아니다.

`state-tool.cjs diff JSON`의 입력은 다음 형태다. 비교 결과는 의미상 동일성을 자동 확정하지 않는다.

```json
{
  "previous_engagement": "/absolute/previous/engagement",
  "previous": {"snapshot_id":"before", "repository_id":".", "file":"src/app.js"},
  "current": {"snapshot_id":"after", "repository_id":".", "file":"src/app.js"}
}
```

`file`을 양쪽에서 생략하면 파일 목록의 추가·삭제·변경·이동 후보를 비교한다.
동일 바이트의 복사본이 여러 개면 이동을 확정하지 않는다. 파일별 diff는 원문 해시를 확인하고
변하지 않은 줄 범위 대응과 patch를 반환한다. 시간/크기 예산 초과는 partial로 표시한다.
이전 근거를 현재 파일의 같은 줄로 대체하지 않는다. 구체적 판정은
[Finding 식별 설계](finding-identity-sync-plan.md)의 원인·통제·호출 맥락 검토를 따른다.

## 관측과 외부 취약점 관리 시스템 준비

로컬 ledger export와 pipeline 결과 저장은 Finding 관측과 outbox 항목을 함께 저장한다.
같은 표시 번호라도 내용이 다른 관측은 기존 취약점을 덮어쓰지 않는다. 명시적 관측 UUID와
revision을 재사용하면서 내용을 바꾸면 충돌로 남긴다. 같은 내용의 재전송은 중복 적재하지 않는다.

Lead용 state helper 명령:

- `observe JSON`: `finding`, 선택적 `metadata`를 관측/outbox에 추가.
- `candidates JSON`: `finding`, 명시적인 `previous_engagements`, 선택적 `options.limit/offset`으로 구조 근거가 겹치는 관측을 조회. 같은 제목·CWE만으로 연결하지 않으며 결과는 UNRESOLVED다.
- `review JSON`: SAME/DISTINCT/UNRESOLVED와 이유 기록. SAME에는 이전/현재 snapshot 근거,
  동일성 판단 항목, 영구 UUID가 필요하다. 현재 직접 연결은 같은 로컬 소스 정체성에 한정하며
  서로 다른 clone/worktree는 중앙 repository 매핑 계약을 확인한 후 확장한다.
  기존 연결의 정정/해제에는 `supersedes_decision_id`가 필요하다. 원관측과 결정 이력은 보존한다.
  이 로컬 연결은 중앙 수신 서비스가 확정하기 전 검토 제안이다.
- `outbox JSON`: `limit`, `after`로 미전송 항목 페이지 조회.
- `receipt JSON`: 수신 API에서 받은 `id`, `payload_hash`, `receipt_id`, `status`를 확인하여
  전송 상태만 기록한다. 수신 확인은 취약점 검증이나 수정 완료를 뜻하지 않는다.

현재 네트워크 전송기는 없다. 외부 취약점 관리 시스템의 실제 API·인증·영구 ID/항목별 receipt 계약을 확인한 뒤
연결한다. RAG 인덱스와 자동 의미 병합도 추가하지 않았다. 원관측과 명시적 검토 근거를
먼저 축적하며, 수신 서비스가 없거나 항목 연결이 미해결이어도 분석은 계속한다.

## 복구·백업·기존 결과 가져오기

짧은 SQLite 트랜잭션과 유한한 busy timeout을 사용한다. 일반 DB 쓰기가 불가능하면
실행 디렉터리 `engagement/recovery/`에 불변 재적재 작업을 남기고 가능한 결과를 보존한다.
저장 상태는 `health`와 작업 응답에 노출한다. 모든 저장 경로가 실패하면 메모리 보존도
프로세스 수명/자원에 제한되며, 영속 저장 완료라고 표시하지 않는다. 미영속 작업 큐는 64 MiB까지 보존하며
초과 작업은 `STATE_BUFFER_FULL`과 원작업을 호출자에게 반환한다. 손상된 spool은 `.invalid`로 보존하고
다른 항목은 계속 복구한다. 복구 후 정상 저장 상태로 돌아가되 격리/미저장 항목은 별도로 표시한다.
DB 손상·미지원 schema를 발견해도 기존 DB를 삭제하거나 초기화하지 않는다.
`ledger-submit`은 현재 버전 비교와 즉시 커밋이 필수라 이 복구 큐를 사용하지 않는다.

바인딩된 CISO/Lead는 다음 명령으로 DB snapshot을 만든다.

```sh
node RUNTIME/scripts/install/state-tool.cjs backup
```

`state-tool.cjs backup`은 SQLite backup API로 실행 루트에 DB snapshot을 만든다.
반환된 `file`과 `persistence`를 확인한다. `BACKED_UP_WITH_PENDING_STORAGE`는 DB snapshot 외에
미복구 작업이 남았다는 뜻이다. 논리 산출물 경로만 복사해서는 전체 백업이 되지 않는다.
`run.json`, 미복구 spool, 보고서는 별도로 함께 보관한다. DB에도 실행 정체성을 기록해 다른 실행의 DB로 대체되지 않도록 확인한다. 열린 `state.db` 파일만 복사해 WAL을 분리하지 않는다.

```sh
node RUNTIME/scripts/install/native-agent.cjs import-legacy /absolute/target /absolute/old-engagement
```

기존 파일의 바이트와 해시를 대조하며 새 실행에 가져온다. 원본은 보존하고 링크/읽기 실패는
항목별 issues로 남긴다. partial import를 완료된 분석으로 해석하지 않는다.

## 구현 검증 (2026-09-21)

Node 20.0.0 / macOS에서 전체 `npm test`의 Node 테스트 1,019개와 자체 검사가 통과했다.
SQLite는 실제 연결 기준 3.53.2이며 root/MCP npm audit 결과는 각각 0건이다.
신규 회차 저장·legacy 재개/import, 동시 append, DB 손상과 재시작 복구, 제한된 메모리 대기,
최소 바인딩 복구, 보고서 발행/export, backup, verifier 봉인, 근거 원문/diff 및 연결 정정을 검사했다.

별도 합성 규모 검증은 2개 Git 레포의 파일 6,000개/함수 6,000개를 모두 처리했다.
소스 스냅샷은 레포별 3,000개이고 타겟 Git 상태는 변하지 않았다.
해당 실행에서 약 19.4초, DB 23.5 MiB, 최대 RSS 약 269 MiB를 관측했다.
이는 로컬 합성 자료의 저장·구조 분석 결과이며 실환경 취약점 탐지율이나 LLM 진단 완료의 보장이 아니다.
