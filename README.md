# dsh-plugin-session-hide

Keeps archived sessions hidden by default and adds one button to the sidebar's
workspace header — immediately left of the search button — that shows or hides
every archived session. Shown archived sessions are listed on their own and stay
grouped by workspace.

## Use

- Archived sessions are hidden from the list (the built-in **隐藏已归档** filter).
  The header button's tooltip reads **显示已归档会话（N 个）**, where N is the
  number of archived sessions (the button itself shows no number).
- Choose the button to show archived sessions (**仅显示已归档**). The button turns
  pressed and its tooltip reads **隐藏已归档会话（N 个）**. Choose it again to hide
  them once more.
- The button mirrors the built-in **视图选项 → 筛选会话** menu and the archive
  notice's **筛选已归档会话** action: they all change the same view state, which the
  app remembers across restarts.

## Notes

- On first enable after installing this version, archived rows that were visible
  are hidden once; afterwards the filter is yours to change.
- The button is a real child of the workspace header (a right-aligned flex slot
  inserted just before the search area, with the button rendered into it through
  a React portal), so it is laid out, spaced and scrolled by the header exactly
  like the search, view-options and add-workspace buttons — no measuring, no
  lag while the sidebar scrolls. It is styled like them too: 28px box, 8px
  corners, 16px glyph, the header's own 4px gap, same hover and focus colours.
- The button is not shown while the sidebar is collapsed to the rail or the
  search box is expanded (its slot is set to `display: none` so the expanded
  search keeps its full width); it comes back by itself. If the host re-renders
  the header, the button is re-attached automatically: header changes are
  observed directly, and a light 500ms heartbeat (a single connectivity check
  per tick) covers a header that is replaced without any notification.
- This version no longer provides the earlier "隐藏会话 / 恢复全部" context-menu
  action, and it removes that version's saved list.

## Develop

```sh
node scripts/validate.mjs                      # static checks + apply/component harness
node --test test/archived-toggle.test.mjs      # pure logic
```
