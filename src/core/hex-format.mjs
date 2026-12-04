export function formatHexPoints(delta,unit='个百分点'){
 return `${delta>=0?'+':''}${delta.toFixed(1)} ${unit}`;
}
