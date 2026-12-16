export const compactBar = { width: 420, height: 62 };

export class BarBounds {
  place(area, current, height, expanded = false) {
    const width = Math.min(area.width, expanded ? 530 : compactBar.width);
    const nextHeight = Math.min(area.height, 670, Math.max(compactBar.height, Math.ceil(height)));
    if (!current) {
      this.center = area.x + area.width / 2;
      this.top = area.y + 12;
    } else if (current.x !== this.last?.x || current.y !== this.last?.y) {
      this.center = current.x + current.width / 2;
      this.top = current.y;
    }
    const x = Math.max(
      area.x,
      Math.min(Math.round(this.center - width / 2), area.x + area.width - width),
    );
    const y = Math.max(area.y, Math.min(this.top, area.y + area.height - nextHeight));
    this.last = { x, y, width, height: nextHeight };
    return this.last;
  }
}
