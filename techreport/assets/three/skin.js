// MANO bare hands share one natural skin material. Worn hands follow the figure palette.
import {MeshStandardMaterial, DoubleSide} from 'three';
export const bareHand = () => new MeshStandardMaterial({
  color:0xe6ae91, roughness:.64, metalness:0, side:DoubleSide
});
