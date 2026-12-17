// Only explicit color + digit observations qualify. Never infer from question text.
export function observedAnswerDirection(evidence) {
  const text=String(evidence || '').normalize('NFKC');
  const observations={dark:new Set(),red:new Set()};
  const pattern=/(深藍(?:色|筆)?|深蓝(?:色|笔)?|深色|黑(?:色|筆)?|粉紅(?:色|筆)?|粉红(?:色|笔)?|紅(?:色|筆)?|红(?:色|笔)?|紫(?:色|筆)?)(?:的|手寫|手写|數字|数字|作答|答案|為|为|是|寫|写|筆跡|筆|色|\s|[「『“"'：:=（(])*([1-4])(?![0-9])/gu;
  for(const m of text.matchAll(pattern))observations[/^(深|黑)/u.test(m[1])?'dark':'red'].add(Number(m[2]));
  return {original:observations.dark.size===1?[...observations.dark][0]:null,corrected:observations.red.size===1?[...observations.red][0]:null};
}
