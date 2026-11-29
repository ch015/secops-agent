# 원장 기반 보고서 작성 계약

VA 초기·그룹·targeted·feedback 보고서와 Lead 수렴 후 발행 초안에 적용한다.
분석·판단·독립 검토 순서는 유지한다. 설치형 실행에서는 먼저 바인딩된
`api state.report-compose`, `api state.report-save`, `api state.report-check` 계약을 확인한다.
Claude는 반환된 명령의 본인 `--identity`를 유지한다. 세부 형식은
[저장 계약](../../../docs/analysis-storage.md)을 따른다.

1. **원장을 먼저 보존한다.** 허용된 `state.write`/`write-file`로 미완료 초안도 남길 수 있다.
   SQLite의 구조 검사·조건부 수락은 `ledger-submit`을 사용한다. 후보별 v3 추론·증거·판정은
   원장에 작성하고, 보고서에서 새 심각도·상태를 만들어 원장과 다르게 유지하지 않는다.
   Security Score는 기존 scoring 절차에서 계산해 기록한다. CVSS v3.1 Base는 작성한 `cvss_vector`에서
   도구가 계산한다. `cvss`/`cvss_score`도 기록하면 벡터와 일치해야 한다. 환경/시간 점수를 Base로
   간주하지 않으며, 지원하지 않는 벡터를 임의 변환하지 않는다. 미상은 null로 남긴다.
2. **설명은 섹션 JSON에 한 번 작성한다.** 각 섹션은 `key`와 줄바꿈으로 끝나는 `content`를 갖는다.
   상세 근거·6-step 영향도·Negative Findings·미확인 조건·규제 참조 등 기존 보고서 내용은 유지한다.
   공통 집계/목록은 `generated: candidate-summary`와 `generated: findings-table`로 생성한다.
   Tier·evidence class와 CVSS 벡터는 원장에 두며 조립 시 추론하지 않는다.
3. **인덱스 초안은 연결만 작성한다.** engagement/phase/round/generated_at, `source_report`,
   `pentest_plan`, 모든 후보 ID→섹션 key의 `candidate_sections`를 지정한다. 병합·반증·보류 후보도
   포함한다. 제목·심각도·건수·줄번호를 보고서에서 다시 추출하지 않는다.
4. **명시한 원장으로 조립한다.** `report-compose`에 `sections`, `index`, `ledgers`를 전달한다.
   VA는 현재 round/group/unit의 원장을 선택한다. 수렴 초안은 발행 게이트가 선택할 전체 원장과
   최종 `classification`을 명시한다. 여러 라운드의 전량 원장을 중복 합치거나 mtime으로 고르지 않는다.
   분류를 선택하면 후보 집합과 `reviewed_input_digest`가 일치해야 한다. 별칭이 충돌하면 최종
   `final_status`/`final_severity`를 명확히 기록하고 실제 변경된 판단을 재검토한다.
5. **조립된 쌍을 함께 저장한다.** SQLite에서는 같은 선택, 미리보기의 `input_sha256`, 기존 본문의
   `expected_report_sha256`(신규는 `null`)로 `report-save`를 실행한다. 응답 유실 시 같은 요청을
   재시도한다. `SAVED` 후 `report-check`로 쌍을 확인한다. canonical `NN_va_result-*`/`NN_verify_result-*`
   중간 문서는 이후 수렴/독립 리뷰의 완료를 요구하지 않고 저장한다. 저장 성공은 발행 승인이 아니다.
   최종 report/publish 게이트는 이의·증거·분류·점수를 모두 검사한다. 저장이 거절되면 원장·섹션
   초안은 보존하고 미완료 사유를 남긴다. 필드를 지우거나 파일명을 바꿔 검사를 우회하지 않는다.
6. **하류 자료는 저장된 인덱스를 참조한다.** handoff의 공통 수치·경로와 delta의 줄번호는 같은
   인덱스에서 가져온다. recon/건강도/영향 관계처럼 별도의 판단은 기존 계약대로 작성한다.
   `classification_complete`와 호환 별칭 `publish_allowed`는 미분류(CANDIDATE/UNCLASSIFIED)가
   없는지만 뜻한다(`publish_allowed_scope: classification_completeness_only`). 원장 요약과 인덱스는
   동일 기준을 사용한다. 점수 0점이나 PENDING/BACKLOG 존재 자체로 이 값을 false로 바꾸지 않는다.
   조립기의 `publication_check: not_performed`/`publication_checked: false`는 별개로 발행 미검사를 뜻한다.
   실제 발행은 기존 report-gate와 publish 검증으로 결정하며, 요약 플래그를 승인으로 사용하지 않는다.
   구형 조립기는 인덱스의 `publish_allowed`를 항상 false로 썼다. 구형 원장/인덱스 차이는 이 의미
   차이를 먼저 확인하고, 판단·증거를 바꾸거나 값만 강제로 맞춰 해소하지 않는다.
R0.5 이전 Verifier에게 VA 원장·보고서·인덱스를 전달하지 않는다.

초기 예시: `01_va_report_sections-1st.json` → `01_va_result-1st.md` +
`01_va_findings_index-1st.yaml`. 그룹/단위 이름은 실제 예약과 기존 산출물 이름을 따른다.
피드백은 `03_va_report_sections-<ordinal>.json`과 해당 라운드의 report/index를 사용하며,
갱신한 전량 원장 `03_va_raw_findings_ledger-<ordinal>.yaml`도 반드시 반환한다. delta는 전량 원장을 대체하지 않는다.
변경 없는 섹션은 직전 섹션 원문을 재사용한다. 이전 실행에 섹션 파일이 없으면 기존 보고서와
인덱스를 대조해 내용을 보존하며 전환한다. 새 보고서 줄번호는 재계산하고 이전 줄번호를 재사용하지 않는다.
후보를 보류/반증/병합했다는 이유로 전량 원장에서 삭제하지 않는다. fresh VA/Verifier 계약은 유지한다.

구형 파일 engagement는 같은 `report-compose`로 생성한 바이트를 허용된 저장 명령으로 기록하고
`report-check`로 검사한다. 파일 두 개의 저장이 원자적이라고 표시하지 않는다. SQLite 저장 실패를
이 경로로 우회하지 않는다. 새 런타임 API가 없는 과거 설치 스냅샷은 해당 버전 계약을 유지한다.

수렴 후 CISO는 저장된 `publication-draft.md`와 `publication-findings-index.yaml`로 기존 종합
게이트를 통과한 뒤 `publish publication-draft.md security-report.md publication-findings-index.yaml`을
호출한다. 발행 시 선택한 원장·분류와 인덱스의 입력 연결을 다시 확인한다. Lead의 수렴 YAML과
등가성·심각도 판단 기록, 기존 fanout commit 및 필수 검증은 그대로 필요하다.

`report-compose/save/check` 응답의 `operation_metrics`는 이 로컬 도구의 시간·오류·재시도 기록이다.
Lead/CISO는 `state.metrics`로 이를 단계별로 조회한다. 모델 분석 시간·승인 대기·전체 계정 토큰을
이 수치에서 추정하지 않는다. 실제 호스트가 반환한 사용량만 기존 `record-result`에 전달하며,
미상 값은 null로 남긴다. 계측 실패는 성공한 저장을 다시 작성할 이유가 아니다.

경영진 요약의 인덱스는 `audience: executive`, `full_report: <최종 전체 보고서명>.md`를 기록한다.
조립기는 최대 10섹션·240줄·32 KiB를 적용한다. 범위/핵심 위험/우선 조치/한계와 전체 보고서 링크를
작성하고 후보별 상세 본문을 복제하지 않는다. `generated: candidate-register`는 보류·병합·반증을
포함한 모든 후보의 짧은 목록을 만든다. 여러 candidate_sections를 이 한 섹션에 연결할 수 있다.
큰 진단은 공통 집계 섹션에 연결하고 상세 목록은 전체 보고서를 참조한다. 인덱스의 전량 후보는
보존하며, 요약의 section 연결을 개별 취약점의 상세 증거가 실렸다는 의미로 해석하지 않는다.
기술 보고서는 `audience: technical` 또는 기존 생략 형식을 사용한다.
