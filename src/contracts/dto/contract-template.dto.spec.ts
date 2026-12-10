import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { SaveContractTemplateDto } from './contract-template.dto';

const errorsOf = async (body: object) =>
  (await validate(plainToInstance(SaveContractTemplateDto, body))).map(
    (e) => e.property,
  );

describe('SaveContractTemplateDto', () => {
  it('이름만으로도 받는다 — 근무지는 빠지거나 null 이면 근무지 없음', async () => {
    expect(await errorsOf({ name: '주방 파트' })).toEqual([]);
    expect(await errorsOf({ name: '주방 파트', storeId: null })).toEqual([]);
  });

  it.each([
    'name',
    'workLocation',
    'jobTitle',
    'annualLeaveTerms',
    'severancePayTerms',
  ])(
    '%s 에 NUL 문자가 있으면 400 — DB 가 받지 않아 500 이 된다',
    async (key) => {
      expect(
        await errorsOf({ name: '주방 파트', [key]: '가\u0000나' }),
      ).toEqual([key]);
    },
  );

  it.each([[[[]]], [['MON']], [[null]]])(
    '근무 요일 원소가 객체가 아니면(%j) 400 — 배열 안의 배열은 ValidateNested 가 통과시킨다',
    async (workDays) => {
      expect(await errorsOf({ name: '주방 파트', workDays })).toEqual([
        'workDays',
      ]);
    },
  );
});
