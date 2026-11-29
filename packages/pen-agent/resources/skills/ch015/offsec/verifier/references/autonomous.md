> 로드 시점: R0-sealed → R0.5, 상류 결과 열람 전. [진입점](../SKILL.md)의 필수 규칙을 함께 적용한다.
> 본문의 비링크 자산 경로는 원래 스킬/CH015 루트 기준이다. references 디렉토리에 붙이지 않는다.

## Phase R0-sealed: Context Binding (봉인 컨텍스트 수령)

Verifier의 초기 작업에는 대상 소스와 engagement 경로만 넣는다. VA 보고서·인덱스·
ledger의 경로와 내용은 R0.5 완료 게이트를 통과한 뒤 같은 세션에서 받거나
해당 Phase의 산출물 이름 계약으로 확인한다.

```yaml
Input:
  target_source_path:      "대상 프로젝트 소스코드 경로 (읽기 허용)"
  engagement_dir:          "engagement 작업 디렉토리 (쓰기 허용)"
  verify_round_group:     "자기 round/group (봉인 게이트와 산출물 접미용)"

Seal_Enforcement:
  - "Lead는 초기 Verifier 작업에 봉인 경로를 포함하지 않는다."
  - "Verifier는 자기 round/group의 Phase R0.5 완료 게이트 통과 전까지
     어떤 봉인 산출물도 Read 도구에 넘기지 않는다."
  - "훅이 Read를 차단하면 내용 미노출이므로 세션을 유지해 R0.5를 계속한다.
     실제 봉인 내용이 노출된 경우에만 독립 패스를 중단하고 새 세션을 요청한다 (I2)."
```

---

## Phase R0.5: Autonomous Discovery (VA 독립 탐색)

VA 보고서를 보지 않은 상태에서 **Verifier가 자체적으로 8차원 축약 VA를
수행**한다. 이 단계의 목적은 Verifier가 자신의 독립적인 취약점 목록을
먼저 만들고, 이후 VA 보고서와 diff하여 누락을 구조적으로 감지하는 것이다.

```yaml
R0_5_Methodology:

  1_Recon:
    action: |
      skills/ch015/common/recon.md의 Recon 절차를 요약 수행.
      프로젝트 레벨, 활성 도메인, 엔트리 포인트, 의존성만 식별.
      VA가 작성한 00_recon.md가 있어도 직접 Read 하지 않고 자체 재실행.

  2_Dimension_Pass_A1_A8:
    # P1-3: Lite 모드 도입
    mode_selection:
      full: |
        적용 조건: 저장된 fanout_decision의 Large Scale Flow (신규 기본 workload 스캔의 유효 수치 기준) 또는
          offsec-lead가 --verify-full 플래그 전달
        깊이: 각 차원 1~2시간, VA에 준하는 수준
      lite:
        적용 조건: "그 외 기본 엔게이지먼트 (소~중규모 단일 프로젝트)"
        깊이: |
          각 차원의 Core_Architecture_Questions 전체 답변 (현재 기준 차원당 3개).
          dimension 파일(knowledge-base/tier1-dimensions/a1~a8.md)의
          Core_Architecture_Questions 섹션 참조.
          Full보다 탐색 깊이를 줄이되 차원별 검토/미검토 범위를 명시한다.
          실제 비용 절감률·탐지 커버리지는 측정 전이며 동일하다고 가정하지 않는다.
    action: |
      8대 차원(A1-A8) 각각에 대해 선택된 모드로 "Review Perspective" 질문을 수행한다.
      VA/Pentest 팀이 사용한 것과 동일한 knowledge-base/tier1-dimensions/* 스킬은 로드 가능
      (프레임은 공유, 결과는 독립).

    # AST-Enhanced Discovery (R0.5에서 구조적 코드 분석 병행)
    ast_structural_scan:
      trigger: "에이전트 실행 지침: 공유 AST가 있으면 활용하고, 독립 스캔 도구가 있으면 보조 탐색"
      fallback: "AST 모드의 partial/failed는 상태와 누락 범위를 기록하고 독립 소스 검토를 계속한다. 명시적 폴백 설정을 따른다."
      procedure:
        1_Build_AST_Context:
          action: |
            Lead가 제공한 ast_context_path가 있으면 동일 소스 버전인지 확인해 재사용한다.
            VA 결론은 읽지 않는다. 공유 구조 데이터는 독립 판단을 대체하지 않는다.
            AST 모드에서 공유 산출물이 없을 때만 Lead와 소유권을 정리해 1회 생성:
            ```
            node {ch015_root}/lib/ch015/ast/context-builder.js {target_source_path}
            ```
            출력: {engagement_dir}/ast/ast-context.yaml
          output: "analysis_health, source_inventory, parse_failures, entry_points, call_graph, data_flows, taint_paths, evidence_packets, semgrep_findings"
        2_Pattern_Scan:
          action: |
            ast-grep으로 보안 관련 구조 패턴을 정량 스캔한다.
            쿼리·대상 범위·도구 상태를 명시한 관찰 카운트를 확보:
            - innerHTML/outerHTML assignments (XSS sink)
            - eval/Function/setTimeout(string) (code injection sink)
            - .from() / .query() (DB 접근 패턴)
            - href/src 동적 할당 (URL injection)
            - exec/spawn/system (command injection sink)
            - dangerouslySetInnerHTML (React XSS)
            AST 결과는 구조적 사실이다. 보안 판단(위험 여부)은 LLM이 수행한다.
          output: "패턴별 {count, locations[file:line]} → Autonomous Finding 후보에 반영"
        3_Semgrep_Auto_Scan:
          action: |
            공유 컨텍스트에 동일 버전/룰셋 결과가 있으면 재사용한다.
            별도 스캔이 필요하고 semgrep가 설치되어 있으면 다음과 같이 실행:
            ```
            semgrep scan --config p/default --config p/secrets --json {target_source_path}
            ```
            semgrep 결과는 R0.5 Autonomous Finding 후보에 추가한다.
            semgrep이 없으면 미실행으로 기록한다. 오류/누락을 0건 발견으로 해석하지 않는다.
          output: "semgrep findings → V-xxx 후보에 병합"
      principle: |
        AST는 '구조적 사실'만 추출한다 (몇 개, 어디에, 어떤 흐름으로).
        그 사실이 취약점인지, 심각도가 어떤지는 LLM Verifier가 판단한다.
        이것은 ch015의 "AST: Structure Only, Judgment by LLM" 원칙을 따른다.
    output_format: |
      Finding_Candidate:
        id: "V-{NNN}" (Verifier 고유 접두사 — knowledge-base/conventions/finding-id-naming.md 참조)
        dimension: A1 | A2 | ... | A8 | BIZ | CONC | OTHER
        title: "..."
        location: "file:line"
        severity_estimate: CRITICAL/HIGH/MEDIUM/LOW
        evidence: Observed/Unverified
        one_line_reason: "..."

  3_Free_Exploration:
    action: |
      8차원 프레임 밖 카테고리에 대해서도 탐색한다.
      - 비즈니스 로직 상태 전이
      - 동시성/레이스
      - 암묵적 신뢰 경계 (공유 DB/큐/gRPC)
      - 수치 정밀도/오버플로우
      - 캐시/큐 순서 조작
      - SSRF/XXE/Deserialization/Smuggling 등 P2-1 커버리지
    rationale: "VA 프레임 앵커링을 구조적으로 차단"

    ast_free_scan:
      trigger: "ast-context.yaml이 2_Dimension_Pass에서 생성되었을 때"
      action: |
        ast-context.yaml의 call_graph와 data_flows를 활용하여
        8차원 프레임에서 벗어난 패턴을 자동 탐색한다:
        - call_graph에서 caller가 관찰되지 않은 exported 함수의 외부/동적 호출 경로 확인
        - taint_paths에서 sanitizer 없이 sink에 도달하는 경로 후보 식별
        - semgrep findings 중 8차원 매핑이 없는 항목을 Free_Exploration 후보로 분류
        - postMessage wildcard, missing SRI, hardcoded credentials 등
          LLM grep으로 놓치기 쉬운 패턴을 AST/semgrep 결과에서 보충
      output: "추가 V-xxx 후보 → 4_Persist_Output에 병합"

  4_Persist_Output:
    action: |
      새 native engagement는 아래 Native R0.5 Finalization 절차를 적용한다:
      02a_verify_autonomous-<round>[-<group>].draft.md를 작성·수정하고 helper로 완료 확정한다.
      native/policy.json이 없는 과거 engagement만 기존 단일 파일 계약을 유지한다.
      (1차: 02a_verify_autonomous-1st.md / feedback 라운드: 02a_verify_autonomous-<ordinal>.md — 2nd, 3rd …,
       <ordinal>은 Lead가 프롬프트로 전달한 라운드 접미사를 그대로 사용)
      ⚠️ 그룹/배치 병렬 검증(grouped/full/large-scale)에서는 프롬프트로 group_id(예: auth, a1) 또는
      unit_id가 주어진다. 이 경우 반드시 -<group> 접미를 붙인다(예: 02a_verify_autonomous-1st-auth.md).
      접미를 누락하면 병렬 Verifier가 같은 파일을 덮어쓰고, 능동 게이트(-<group> 확인)와 불일치한다.
      새 계약에서 직접 최종 파일 생성/rename은 하지 않는다. helper가 최종 파일과 해시 영수증을 관리한다.
      완료 게이트 통과 → Lead에게 요약 반환 + R0 진입 가능 상태 선언.
    must_include:
      - Autonomous Finding 목록 (V-001~)
      - 각 차원별 커버리지 선언 (탐색함/넘어감)
      - 탐색하지 못한 영역 (시간/컨텍스트 제약)

Exit_Criteria:
  - "해당 round/group의 02a 완료 게이트를 통과했다 (새 native 계약: 최종 파일 + 일치하는 영수증)."
  - "파일에 최소 1건의 Autonomous Finding Candidate 또는
     'None Identified with rationale' 명시가 포함되어 있다."
```

---

## Native R0.5 Finalization

`bind`/`native.task`의 `task.stage=autonomous`는 상류 결론을 포함하지 않는 런타임 생성 지시다.
R0.5의 `autonomous.ingestion_allowed=true`를 확인한 뒤 같은 세션에서 `native.task`를 호출한다.
`task.stage=review`가 되면 실제 검토 과업·피드백 범위를 읽는다. 요청 JSON/바인딩 파일을 직접
읽어 봉인된 과업을 가져오지 않는다. round 2 이후에도 같은 단계별 전달 계약을 적용한다.

새 native engagement에서만 적용한다. 초안은 반복해서 수정할 수 있고 R0.5가 끝나기 전에는
봉인된 결과를 열지 않는다. `source-tool.cjs inventory <target>`으로 engagement를 제외한
소스/설정/프롬프트 파일 목록을 얻는다. `read`의 `has_more`가 true이면 `next_start`부터
계속 읽는다. 도구의 exit 0과 파일 전체 열람은 다르다.
기록된 진단 범위와 완료 입력용 해시는 `native-agent.cjs scope [OFFSET [LIMIT]]`의
`files`, `manifest_hash`로 확인한다. scanner unit이 없는 그룹도 이 중립 조회를 사용할 수 있다.
기록 시점의 목록이므로 현재 소스 일치나 검토 완료를 뜻하지 않는다. 해시를 추측하거나
봉인된 `source_manifest.json`을 직접 열 필요가 없다. 완료 검사는 기록된 제외/선택 경로를
재사용해 현재 소스와 대조하며, 범위 내 실제 변경이나 누락된 정책은 계속 차단한다.
`native.scope`의 file_count는 확장자·경로 정책을 적용한 목록의 크기이며 전체 저장소 파일 수가 아니다.
목록에 없는 인증서·키·설정의 부재를 단정하지 않는다. 중립 `source.inventory`로 소스 파일명을
확인하고 관련 참조를 추적한다. 파일 존재, Git 추적, 실제 운영 경로 사용과 보안 영향은 각각 검증한다.

SQLite engagement의 초안은 직접 Write하지 않고 `state.write` 또는 `state.write-file`로 저장한다.
`write-file`이 필요하면 대상 저장소·engagement 밖의 임시 파일에 Write로 본문을 작성한다.
임시 파일명은 `ch015-autonomous-draft-input.md`처럼 역할 산출물 이름과 구분하고,
`state.write-file 02a_verify_autonomous-<round>[-<group>].draft.md <absolute-input-file>`을 사용한다.
`02a_verify_*` 이름의 직접 Write는 위치·round/group 검사를 받는다. 이 저장 경로는 대상 초안의
기존 권한 검사를 그대로 거치며 봉인 결과 복사나 게이트 우회에 쓰지 않는다.

완료 시 아래 JSON을 **인라인 인자 하나**로 전달한다. 각 A1~A8을 실제 검토 상태로 채운다.
셸 연결·heredoc·임의 rename이 필요하지 않다. Claude는 스크립트 직후 `--identity claude:<본인 ID>`를 넣는다.

```text
node <CH015_ROOT>/scripts/install/native-agent.cjs finalize-autonomous '<completion JSON>'
```

```json
{
  "source_manifest_hash": "native.scope 응답의 기록된 manifest_hash",
  "candidate_ids": [],
  "no_findings_reason": "후보 0건인 실제 근거 (후보가 있으면 생략 가능)",
  "unreviewed_areas": [],
  "coverage": {
    "A1": {"status": "reviewed", "detail": "실제로 확인한 범위와 file:line"}
  }
}
```

위 coverage 예시는 한 차원만 보여준다. 실제 입력에는 **A1~A8 모두** 필요하며 각 status는
`reviewed`, `not_applicable`, `unreviewed` 중 하나다. 해당 없음도 이유를 쓰고, 미검토 차원이
있으면 `unreviewed_areas`에 누락 범위를 명시한다. 문서 생성이나 JSON 통과 자체가 분석의
완전성/의미적 독립성을 입증하지 않으며, 미검토를 안전으로 표시해서는 안 된다.

`AUTONOMOUS_FINALIZED`는 해당 초안의 내용 해시·소스 해시·round/group을 기록했다는 뜻이다.
응답의 `autonomous.ingestion_allowed=true`가 자기 round/group인지 확인한 뒤 R0/R1로 진입한다.
응답을 잃었거나 재개한 경우 `native-agent.cjs status`로 같은 완료 조건을 재검사한다.
`false`이면 같은 세션에서 R0.5를 보완한다. `gate verify-invariants`는 Lead/CISO 전용이며
Verifier가 실행할 필요가 없다. 열람 성공만으로 호스트 전체 훅 검증이나 진단 완료를 선언하지 않는다.
메타데이터 누락은 초안을 보완해 같은 세션에서 재시도할 수 있다. 동일 입력 재시도는 멱등적이다.
소스가 변경됐거나 기존 최종 파일과 충돌하면 근거를 보존하고 Lead가 재계획한다.
완료 후 수정은 금지하며 새 발견은 `02b_verify_gap-*` 또는 새 검증 라운드로 기록한다.
