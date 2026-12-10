---
id: mem-hXIZW2H9
title: 审计的“上一个调用仍在运行”不等于进程卡死：先核对跨记忆库共享调用竞争
tags:
  - audit
  - diagnostics
  - concurrency
author: Jiachuan Zhu
source: memory_propose
proposed_at: 2026-12-08T09:48:44.097Z
---
When diagnosing the audit message "the previous model call is still running", do not assume an orphan process or a timed-out request. Check whether independently scheduled global/project audits share the same single-flight model caller: an ordinary idle event can start both, and the second is rejected while the first remains healthy. In the 2026-12-08 investigation, two such errors were followed by successful project audits about 47 and 35 seconds later, with no corresponding recent model timeout. The warning records a failed attempt, not proof that a request is still running now. Check store-specific outcomes before recommending process restarts.
