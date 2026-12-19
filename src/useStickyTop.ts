import { useEffect, useState } from 'react';

/** 网站顶栏（.portfolio-header）是 sticky 的：量它的高度，页面里自己的 sticky 栏贴在它下面。手机、电脑高度不一样，换行也会变。 */
export function useStickyTop(): number {
  const [top, setTop] = useState(0);
  useEffect(() => {
    const header = document.querySelector<HTMLElement>('.portfolio-header');
    if (!header || typeof ResizeObserver === 'undefined') return;
    const measure = () => setTop(getComputedStyle(header).position === 'sticky' ? header.getBoundingClientRect().height : 0);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(header);
    return () => observer.disconnect();
  }, []);
  return top;
}
