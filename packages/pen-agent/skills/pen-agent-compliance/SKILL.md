---
name: pen-agent-compliance
description: "기존 code-pentester Finding의 패치 여부나 변경 코드의 추가 위험을 점검할 때 사용한다. 기본 범위는 기존 Finding의 patch-verify다."
---

# pen-agent-compliance

먼저 [실행 계약](../../runtime.md)을 읽고 이 세션에서 가능한 실행 범위를 적용한다.

기존 결과와 명시된 변경 범위를 확인한다. patch-verify/delta-scan/full-reaudit를 구분하고 요청 없이 전수 진단으로 확대하지 않는다.

[원본 명령](../../resources/commands/compliance.md)은 작업 범위·입력·출력 형식의 참고다. Codex/Claude 전용 위임·바인딩·게이트 절차는 실행 계약에 따라 지원 여부를 구분한다.
