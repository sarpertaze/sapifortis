import { isTabColor, type TabColor } from '../../shared/tab-colors';
import { labelValue, type StoredTab } from './workspaces';

type Member = Pick<StoredTab, 'group' | 'tabColor'>;

// Retain the first position of each group and the order of its members.
export function collectGroups<T extends Member>(tabs: T[]) {
  const blocks = new Map<string, T[]>();
  const rows: T[][] = [];
  for (const tab of tabs) {
    const block = tab.group && blocks.get(tab.group);
    if (block) {
      tab.tabColor = block[0].tabColor;
      block.push(tab);
    } else {
      const row = [tab];
      if (tab.group) blocks.set(tab.group, row);
      rows.push(row);
    }
  }
  return rows.flat();
}

export function setMembership<T extends Member>(tabs: T[], tab: T, name: string | undefined, color?: TabColor) {
  if (tab.group === name) return;
  const previous = tab.group;
  const anchor = tabs.findLast(other => other !== tab && other.group === (name ?? previous));
  tab.group = name;
  tab.tabColor = name ? (anchor ? anchor.tabColor : color) : undefined;
  if (!anchor) return;
  tabs.splice(tabs.indexOf(tab), 1);
  tabs.splice(tabs.indexOf(anchor) + 1, 0, tab);
}

export function styleTabs<T extends Member>(tabs: T[], tab: T, input: Record<string, unknown>) {
  const color = input.color;
  if (color !== null && !isTabColor(color)) throw new Error('Invalid tab color.');
  const name = input.group === '' ? undefined : labelValue(input.group);
  const previous = tab.group;
  if (input.rename === true && previous && name && name !== previous) {
    if (tabs.some(other => other.group === name)) throw new Error('Group name already in use.');
    for (const member of tabs) if (member.group === previous) member.group = name;
  }
  setMembership(tabs, tab, name, color ?? undefined);
  for (const member of tabs) {
    if (member === tab || (name && member.group === name)) member.tabColor = color ?? undefined;
  }
}

export function moveTab<T extends Member>(tabs: T[], tab: T, index: number) {
  const from = tabs.indexOf(tab);
  if (index === from) return;
  tabs.splice(from, 1);
  const left = tabs[index - 1], right = tabs[index];
  // A drop inside a group joins it. At a boundary retain membership only when adjacent.
  if (left?.group && left.group === right?.group) {
    tab.group = left.group;
    tab.tabColor = left.tabColor;
  } else if (tab.group && tab.group !== left?.group && tab.group !== right?.group) {
    tab.group = undefined;
    tab.tabColor = undefined;
  }
  tabs.splice(index, 0, tab);
}
