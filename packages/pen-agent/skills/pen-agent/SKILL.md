---
name: pen-agent
policy: policy.json
description: "code-pentester 방식의 보안 분석을 선택·오케스트레이션한다. 단일 작업이면 전문 진입점을 고르고, 다단계 진단이면 아래 플레이북으로 하위 에이전트를 지휘한다."
---

# pen-agent

먼저 [실행 계약](../../runtime.md)을 읽고 이 세션에서 가능한 실행 범위를 적용한다.

작업 유형과 명시된 대상·범위를 파악한다. 단일 작업이면 아래 진입점 하나를 선택하고, 진단 전체를 조율해야 하면 **오케스트레이션 플레이북**을 따른다. 공통 위임 기능을 원본 CH015 호스트 절차(native broker·SQLite 원장·봉인/발행 게이트)의 구현으로 간주하지 않는다.

분석 지침은 [원본 스킬](../../resources/skills/ch015/SKILL.md)을 읽고 해당 단계의 참조를 따라간다.

[원본 명령](../../resources/commands/run.md)은 작업 범위·입력·출력 형식의 참고다. Codex/Claude 전용 위임·바인딩·게이트 절차는 실행 계약에 따라 지원 여부를 구분한다.

## 오케스트레이션 플레이북 (CISO + OffSec Lead)

원본의 CISO/OffSec-Lead 계층은 런타임 구조가 아니라 **이 세션(오케스트레이터)이 수행하는 역할**이다. 원본 역할 정의는 [ciso](../../resources/agents/ciso.md), [offsec-lead](../../resources/agents/offsec/offsec-lead.md)를 참고한다. 원본의 native 자식 spawn은 이 환경에서 `agent_run`/`agent_continue` 위임으로 대체한다. 시작 전 `agent_list`로 실제 등록된 역할과 사용 가능한 도구를 확인한다.

### 편향 금지 (모든 단계 공통)
- 다른 에이전트의 결론을 입력으로 받되 사실로 전제하지 않는다.
- 불확실하면 "안전함"이 아니라 "확인 불가"로 기록한다.
- 권위·다수결·점수 크기로 결론을 정하지 않고, 원본 근거와 평가 전제를 대조한다.

### 1. 범위·레벨 판단 (CISO 역할)
- 사용자 지시에서 대상·scope·탐지 레벨을 확정한다. 필요 시 `ch015.config.json`의 `projectLevel.detection`을 참고한다.
- 명시적으로 지정된 이전 결과 경로만 참조하고, 최신 engagement를 추측하지 않는다.
- 소스 분석 전 [실행 계약](../../runtime.md)의 `scan-scope.mjs`로 대상 루트·파일 해시·제외 근거를 고정한다. 기존 검증 가능한 `source_manifest.json`이 지정됐으면 이를 재사용한다. 범위는 사용자 지시 안에서 정하고, 기본 정책의 제외 경로도 검토한다. 각 자식에게 같은 manifest 경로를 전달하며 스캐너는 `--manifest`로 실행한다. 목록은 대상 밖의 지정 산출 경로에 보관하고 변경된 범위는 새 스냅샷으로 남긴다.

### 2. 실행 순서 (OffSec Lead 역할)
`/skill:pen-agent`로 명시 호출하면 호스트가 [정책 파일](policy.json)을 검증한다. VA/Verifier의 `agent_run.tasks[]`에 `reviewRound`를 지정한다(초기 0, 반려 1·2). 같은 라운드의 생산 작업이 완료된 뒤 검토를 시작하고, 다음 반려는 직전 검토가 완료된 뒤 시작한다. 초기 fanout은 배치 한도 안에서 허용하고 반려마다 새 VA 1개와 Verifier 1개를 사용한다. 검토 역할에 대한 `agent_continue`는 정책상 거부된다. 이 제어는 세션·횟수 제한이며 원본 증거 봉인·발행 게이트의 통과를 뜻하지 않는다.

`VA → Verify → (피드백 → VA 재분석) → Pentest → Report` 순서로 진행하며, 각 단계는 이전 단계 결과를 입력으로 한다.
- **VA**: `agent_run`으로 `va-auditor`에 범위와 산출 경로를 전달해 초안 Finding을 수집한다. va-auditor는 후보 PoC/증거 파일을 **작성**하고 read-only 정적 스캔을 돌릴 수 있으나, 대상 코드를 **실행**하지 않는다(require/엔트리포인트 구동·라이브 프로빙 금지). VA가 쓴 PoC는 **미실행 후보**이며, 실제 실행·확증은 아래 Pentest/Verify 단계에서만 한다.
- **Verify (독립성 필수)**: `verifier`는 **항상 새 task id**로 돌린다. task 본문에 **VA의 결론·판정을 넣지 않고**, "이 소스 범위에서 아래 주장을 독립적으로 재도출하라"는 형태로 재검증 대상만 전달한다. 이미 결과를 본 세션을 독립 검증자로 전환하지 않는다. (세션 격리는 `agent_run`이 보장하고, 결론 미노출은 오케스트레이터가 지킨다.)
- **피드백 루프**: [원본 피드백 계약](../../resources/skills/ch015/common/offsec-lead/feedback.md)에 따라 매 반려 라운드마다 `va-auditor`와 `verifier`를 각각 새 task id로 실행한다. 기존 세션을 새 독립 검토로 간주하지 않는다. 이전 후보 ID·이의·반환된 산출물 경로를 보존하고 새 라운드 산출물에 연결한다.
- **Pentest**: `pentester`에 VA의 Pending_Verification 목록을 전달한다. bash가 열려 있으나 **라이브 실행은 사용자가 명시 승인한 대상·범위에서만** 수행하고, 그 외는 소스 기반으로 남긴다.
- **Report**: `reporter`에 검증된 증거와 각 단계의 미완료 상태, 그리고 산출 파일 경로를 전달해 최종 보고서 초안을 작성한다.
- **파일 소유권**: 쓰기 권한을 가진 역할(va-auditor/verifier/pentester/reporter)이 여럿이므로, 각 writer에게 **겹치지 않는 산출 경로**를 할당한다. 각 역할은 자기 산출물만 쓰고 대상 소스와 타 역할 산출물은 수정하지 않는다. ast-grep/semgrep 정적 스캔은 `scripts/static-scan.mjs` 래퍼로 연결돼 있다([실행 계약](../../runtime.md)의 정적 분석 헬퍼 절 참고). 원본 tree-sitter 콜그래프/taint 파이프라인(`ast-context.yaml`)은 범위 밖이라 해당 Phase는 미지원/대기로 남긴다.

### 3. 품질 게이트 (CISO/Lead 역할)
- 각 단계 결과의 커버리지와 증거를 검토한다. 피드백 반려는 위의 새 VA/Verifier 세션 계약을 적용한다. 같은 세션의 단순 설명 보완을 독립 검증이나 새 피드백 라운드로 표시하지 않는다.
- `coverage.unprocessed`를 정책상 제외(`coverage.excluded`)와 구분한다. 미분석 파일은 적합한 도구나 직접 소스 검토로 보완하고, 기존 분석 산출물에 파일·근거·결과 또는 미완료 사유를 남긴다. 스캐너 결과는 수정하지 않으며, 단순 `ran`이나 발견 0건을 전체 진단 완료로 해석하지 않는다.
- **최대 2회 반려 후**에는 남은 조건과 pending_reason을 보존하고 추가 반복을 멈춘다. 반복 종료를 검증 통과로 바꾸지 않으며 미확인 조건을 보고서 초안에 명시한다.

### 4. 수렴·한계 표시
- 관점별(공격자/방어자/검증자) 심각도와 중복·사실 충돌을 정리해 최종 분류를 기록한다.
- **VA가 작성한 후보 PoC는 "미실행 후보"로만 취급**한다. 게이트된 Pentest/Verify 단계가 실제로 실행·재도출한 증거가 없는 한 CONFIRMED로 승격하지 않는다. 중복 PoC는 수렴 시 채택본만 남기고 나머지는 떨쳐낸다.
- 이 플레이북은 원본의 봉인·발행 게이트를 대체하지 않는다. 검증된 증거로 **초안**을 만들 수 있으나 `published`·공식 완료·독립 검증 통과로 표시하지 않는다.

## 전문 진입점

| 요청 | 스킬 진입점 |
| --- | --- |
| va | [pen-agent-va](../pen-agent-va/SKILL.md) |
| verify | [pen-agent-verifier](../pen-agent-verifier/SKILL.md) |
| pentest | [pen-agent-pentest](../pen-agent-pentest/SKILL.md) |
| redteam | [pen-agent-redteam](../pen-agent-redteam/SKILL.md) |
| feedback | [pen-agent-feedback](../pen-agent-feedback/SKILL.md) |
| compliance | [pen-agent-compliance](../pen-agent-compliance/SKILL.md) |
| fix | [pen-agent-fix](../pen-agent-fix/SKILL.md) |
| report | [pen-agent-report](../pen-agent-report/SKILL.md) |
| status | [pen-agent-status](../pen-agent-status/SKILL.md) |
