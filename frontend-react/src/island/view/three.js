// Late-bound handles to the 3D WebGL modules so shared UI panels (cards, hall,
// graph) do not statically import the 3D engine when ?mode=2d loads.
export const three = { GX: null, Land: null, Isle: null, Planet: null }
