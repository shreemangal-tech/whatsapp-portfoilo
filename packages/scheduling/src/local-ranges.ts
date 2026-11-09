export function subtractScheduleBreaks(
  range: { startLocalTime: string; endLocalTime: string },
  breaks: readonly { startLocalTime: string; endLocalTime: string }[],
): { startLocalTime: string; endLocalTime: string }[] {
  let segments = [range];
  for (const scheduleBreak of breaks) {
    segments = segments.flatMap((segment) => {
      if (
        scheduleBreak.endLocalTime <= segment.startLocalTime ||
        scheduleBreak.startLocalTime >= segment.endLocalTime
      ) {
        return [segment];
      }
      return [
        ...(scheduleBreak.startLocalTime > segment.startLocalTime
          ? [
              {
                startLocalTime: segment.startLocalTime,
                endLocalTime: scheduleBreak.startLocalTime,
              },
            ]
          : []),
        ...(scheduleBreak.endLocalTime < segment.endLocalTime
          ? [
              {
                startLocalTime: scheduleBreak.endLocalTime,
                endLocalTime: segment.endLocalTime,
              },
            ]
          : []),
      ];
    });
  }
  return segments;
}
