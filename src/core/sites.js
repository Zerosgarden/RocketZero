// Places to land. `zone` is the area around the target (half length, half width) where standing is fine.
export const SITES = {
  ship: { name: 'Ship', land: false, height: 6.5, zone: [32, 13] },
  coast: { name: 'Coast', land: true, height: 0, zone: [110, 110] },
  desert: { name: 'Desert', land: true, height: 0, zone: [600, 600] },
};
