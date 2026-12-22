// AREA ROADS (design data, not ROM): moved here from labs/redesign/data.js so the real game (areamap.js) and the lab share ONE table. Keep them in this one file (plan section 7: roads are my tracing).
/** AREA ROADS: the road of each kingdom's castle-town picture (03_05_BG_castlemap_NN_lo, 272 x 208), traced by eye along the paths, bridges and walls painted in it, ending at the castle gate. The Route ranks are spread along it. */
export const AREA_ROAD = {
  0: [[25, 182], [62, 160], [90, 138], [125, 128], [148, 108], [165, 86], [195, 70], [218, 58]],   // kingdom 0 (castlemap_00): a Gym place now that the home is random (traced by eye like the others: the field path, the sand road, the courtyard to the castle gate)
  4: [[45, 178], [95, 165], [135, 148], [175, 132], [210, 112], [235, 92], [215, 60], [205, 30]],
  1: [[30, 150], [70, 135], [100, 118], [125, 100], [155, 98], [190, 100], [222, 82], [236, 55], [240, 30]],
  11: [[10, 150], [48, 134], [90, 115], [128, 102], [158, 98], [190, 100], [212, 92], [216, 70], [216, 48]],
  2: [[88, 132], [110, 112], [135, 98], [160, 88], [188, 92], [215, 80], [238, 62], [240, 35]],
  3: [[25, 65], [70, 72], [110, 75], [150, 92], [190, 98], [215, 95], [222, 70], [222, 40]],
  12: [[85, 185], [110, 175], [135, 160], [160, 150], [185, 140], [210, 128], [225, 105], [215, 85], [225, 60]],
  6: [[15, 165], [55, 160], [88, 152], [120, 135], [150, 122], [178, 108], [205, 85], [212, 55]],
  5: [[30, 185], [70, 168], [110, 155], [150, 150], [185, 140], [205, 125], [230, 105], [240, 75], [245, 45]],
  14: [[50, 175], [90, 185], [122, 170], [136, 148], [150, 128], [160, 105], [180, 82], [190, 58]],
};
