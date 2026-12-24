export class StaffAppVersionDto {
  /** 최소 버전. 이보다 낮은 앱은 업데이트할 때까지 막는다. @example 1.0.0 */
  minVersion: string;

  /** 최신 버전. 이보다 낮은 앱에는 안내만 한다. @example 1.1.0 */
  latestVersion: string;
}

export class StaffAppVersionsResponseDto {
  /** 안드로이드. 값이 없으면 null 이고 앱은 막지 않는다. */
  android: StaffAppVersionDto | null;

  /** 아이폰. 값이 없으면 null 이고 앱은 막지 않는다. */
  ios: StaffAppVersionDto | null;
}
