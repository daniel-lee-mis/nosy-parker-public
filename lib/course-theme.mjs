export function courseHue(course) {
  // Make the color independent of each account's enrollment order.
  let hash=0;
  for (const char of course.id) hash=(Math.imul(31,hash)+char.codePointAt(0))>>>0;
  return (213+(hash%360)*137)%360;
}
