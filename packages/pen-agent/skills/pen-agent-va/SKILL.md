---
name: pen-agent-va
description: "code-pentester 방법론으로 로컬 소스코드의 보안 아키텍처, 신뢰 경계, 데이터 흐름과 취약점 후보를 분석할 때 사용한다."
---

# pen-agent-va

먼저 [실행 계약](../../runtime.md)을 읽고 이 세션에서 가능한 실행 범위를 적용한다.

8대 아키텍처 차원과 실제 소스 근거를 기준으로 분석한다. 현재 단계 참조만 읽고 미검증 조건을 기록한다.

분석 지침은 [원본 스킬](../../resources/skills/ch015/offsec/va/SKILL.md)을 읽고 해당 단계의 참조를 따라간다.

[원본 명령](../../resources/commands/va.md)은 작업 범위·입력·출력 형식의 참고다. Codex/Claude 전용 위임·바인딩·게이트 절차는 실행 계약에 따라 지원 여부를 구분한다.
