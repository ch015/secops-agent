---
name: pen-agent-verifier
description: "code-pentester 분석 결과의 증거와 오탐을 검토할 때 사용한다. 독립 검증은 상류 결과를 보지 않은 별도 세션과 원본 봉인 조건을 요구한다."
---

# pen-agent-verifier

먼저 [실행 계약](../../runtime.md)을 읽고 이 세션에서 가능한 실행 범위를 적용한다.

상류 결과를 보기 전에 별도 세션 여부와 허용된 소스 범위를 확인한다. R0.5 이전에는 autonomous 참조와 소스만 읽는다. 이미 결과를 본 경우 독립 검증으로 진행하지 않는다.

분석 지침은 [원본 스킬](../../resources/skills/ch015/offsec/verifier/SKILL.md)을 읽고 해당 단계의 참조를 따라간다.

[원본 명령](../../resources/commands/verify.md)은 작업 범위·입력·출력 형식의 참고다. Codex/Claude 전용 위임·바인딩·게이트 절차는 실행 계약에 따라 지원 여부를 구분한다.
