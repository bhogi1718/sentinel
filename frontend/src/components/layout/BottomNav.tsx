import { useState } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { Icon } from "@/components/ui/Icon";
import { useCurrentOrg } from "@/features/org/useOrg";
import { navItemsFor } from "./navItems";

/// How many destinations sit in the bar itself. More than this and the
/// labels no longer fit a phone; the rest go behind "More".
const MAIN_LABELS = ["Overview", "Devices", "Alerts", "Activity"];

const tabClass = (active: boolean) =>
  `flex min-w-0 flex-1 flex-col items-center justify-center gap-xs py-2 transition-colors duration-200 ${
    active ? "font-semibold text-primary" : "text-on-surface-variant"
  }`;

/// Mobile tab bar - the same destinations as the desktop sidebar: the first
/// few as tabs, the rest in a sheet opened by "More".
export function BottomNav() {
  const { org, can } = useCurrentOrg();
  const { pathname } = useLocation();
  const [moreOpen, setMoreOpen] = useState(false);

  const items = navItemsFor(org.id, can);
  const main = items.filter((item) => MAIN_LABELS.includes(item.label));
  const more = items.filter((item) => !MAIN_LABELS.includes(item.label));
  const moreActive = more.some((item) => pathname.startsWith(item.to));

  return (
    <>
      {moreOpen && <button type="button" aria-label="Close menu" className="fixed inset-0 z-40 bg-black/40 md:hidden" onClick={() => setMoreOpen(false)} />}
      <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-50 border-t border-outline-variant bg-surface-container-high pb-safe md:hidden">
        {moreOpen && (
          <div className="grid grid-cols-3 gap-xs border-b border-outline-variant p-sm">
            {more.map(({ to, label, icon }) => (
              <NavLink
                key={to}
                to={to}
                onClick={() => setMoreOpen(false)}
                className={({ isActive }) =>
                  `flex flex-col items-center gap-xs rounded-lg px-xs py-sm text-center ${isActive ? "bg-primary/10 text-primary" : "text-on-surface-variant hover:bg-white/5"}`
                }
              >
                <Icon name={icon} size={22} />
                <span className="text-body-sm">{label}</span>
              </NavLink>
            ))}
          </div>
        )}
        <div className="flex h-16 items-stretch px-xs">
          {main.map(({ to, shortLabel, icon, end }) => (
            <NavLink key={to} to={to} end={end} onClick={() => setMoreOpen(false)} className={({ isActive }) => tabClass(isActive)}>
              <Icon name={icon} size={22} />
              <span className="max-w-full truncate font-mono text-[10px] uppercase tracking-wider">{shortLabel}</span>
            </NavLink>
          ))}
          {more.length > 0 && (
            <button type="button" aria-expanded={moreOpen} onClick={() => setMoreOpen((open) => !open)} className={tabClass(moreOpen || moreActive)}>
              <Icon name="more_horiz" size={22} />
              <span className="font-mono text-[10px] uppercase tracking-wider">More</span>
            </button>
          )}
        </div>
      </nav>
    </>
  );
}
