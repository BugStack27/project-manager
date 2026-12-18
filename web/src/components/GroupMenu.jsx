import { useEffect, useRef, useState } from 'react';
import { IC } from '../icons.jsx';

const MENU_W = 168;
const MENU_PAD = 8;
const ITEM_H = 30;
const GAP = 1;
const SEP_H = 7;

/**
 * 分组「更多操作」：重命名与删除。
 * 与项目行菜单同一套弹出逻辑与样式，删除同样走两步确认（5 秒自动撤销）。
 */
export default function GroupMenu({ group, buttonClassName, onRename, onDelete }) {
  const [menu, setMenu] = useState(null); // { left, top }
  const [armed, setArmed] = useState(false);
  const btnRef = useRef(null);
  const menuRef = useRef(null);

  useEffect(() => {
    if (!menu) return undefined;
    const close = () => {
      setMenu(null);
      setArmed(false);
    };
    const onDown = (e) => {
      if (btnRef.current?.contains(e.target)) return;
      if (menuRef.current?.contains(e.target)) return;
      close();
    };
    const onKey = (e) => {
      if (e.key === 'Escape') close();
    };
    document.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [menu]);

  // 两次确认之间给 5 秒：与弹窗里的危险按钮同一口径
  useEffect(() => {
    if (!armed) return undefined;
    const t = setTimeout(() => setArmed(false), 5000);
    return () => clearTimeout(t);
  }, [armed]);

  function toggleMenu(e) {
    e.stopPropagation();
    if (menu) {
      setMenu(null);
      setArmed(false);
      return;
    }
    const r = e.currentTarget.getBoundingClientRect();
    const height = MENU_PAD * 2 + ITEM_H * 2 + GAP + SEP_H;
    const left = Math.max(8, Math.min(r.right - MENU_W, window.innerWidth - MENU_W - 8));
    const below = r.bottom + 4;
    const top = below + height > window.innerHeight - 8 ? Math.max(8, r.top - height - 4) : below;
    setMenu({ left, top });
  }

  function closeAll() {
    setMenu(null);
    setArmed(false);
  }

  return (
    <>
      <button
        ref={btnRef}
        className={buttonClassName}
        onClick={toggleMenu}
        title="分组操作"
        aria-label="分组操作"
        aria-haspopup="menu"
        aria-expanded={!!menu}
      >
        {IC.dots}
      </button>
      {menu ? (
        <div
          className="pmenu-pop"
          ref={menuRef}
          style={{ left: menu.left, top: menu.top, width: MENU_W }}
          role="menu"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            className="pmenu-item"
            role="menuitem"
            onClick={() => {
              closeAll();
              onRename(group);
            }}
          >
            <span className="ico">{IC.pencil}</span>
            重命名分组
          </button>
          <div className="pmenu-sep" />
          <button
            className={'pmenu-item pmenu-danger' + (armed ? ' armed' : '')}
            role="menuitem"
            title={
              armed
                ? '再点一次立即删除分组'
                : '删除分组后，组内项目回到侧栏列表，不会被删除'
            }
            onClick={() => {
              if (!armed) {
                setArmed(true);
                return;
              }
              closeAll();
              onDelete(group);
            }}
          >
            <span className="ico">{IC.trash}</span>
            {armed ? '确认删除分组' : '删除分组'}
          </button>
        </div>
      ) : null}
    </>
  );
}
