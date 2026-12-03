'use strict'

const FACILITIES = Object.freeze([
  Object.freeze({ code: '001', name_en: 'NPW 500 BED' }),
  Object.freeze({ code: '002', name_en: 'MNMA SDG' }),
  Object.freeze({ code: '003', name_en: 'Other' }),
  Object.freeze({ code: '004', name_en: 'MNCWA Maternity Homes' }),
  Object.freeze({ code: '005', name_en: 'Nay Pyi Taw Public Health Department', region: 'Nay Pyi Taw' }),
  Object.freeze({ code: '006', name_en: 'Pyinmana Township Public Health Department', township: 'Pyinmana' }),
  Object.freeze({ code: '007', name_en: 'Pyinmana General Hospital (200 Bedded)', township: 'Pyinmana' }),
  Object.freeze({ code: '008', name_en: 'MCH (Pyinmana)', township: 'Pyinmana' }),
  Object.freeze({ code: '009', name_en: 'Ywar Kawk (East) SRHC', township: 'Pyinmana' }),
  Object.freeze({ code: '010', name_en: 'Paung Laung SRHC', township: 'Pyinmana' }),
  Object.freeze({ code: '011', name_en: 'Ywar Kawk (West) SRHC', township: 'Pyinmana' }),
  Object.freeze({ code: '012', name_en: 'U Yin Su SRHC', township: 'Pyinmana' }),
  Object.freeze({ code: '013', name_en: 'Nat Tha Ye RHC', township: 'Pyinmana' }),
  Object.freeze({ code: '014', name_en: 'Zee Hpyu Pin SRHC', township: 'Pyinmana' }),
  Object.freeze({ code: '015', name_en: 'Naung Pin Thar SRHC', township: 'Pyinmana' }),
  Object.freeze({ code: '016', name_en: 'Sin Thay SRHC', township: 'Pyinmana' }),
  Object.freeze({ code: '017', name_en: 'Kin Mun Tan SRHC', township: 'Pyinmana' }),
  Object.freeze({ code: '018', name_en: 'Zee Kone RHC', township: 'Pyinmana' }),
  Object.freeze({ code: '019', name_en: 'Thit Lay Lone SRHC', township: 'Pyinmana' }),
  Object.freeze({ code: '020', name_en: 'Myauk Lut Kone SRHC', township: 'Pyinmana' }),
  Object.freeze({ code: '021', name_en: 'Pyu Twin SRHC', township: 'Pyinmana' }),
  Object.freeze({ code: '022', name_en: 'Taung Thar SRHC', township: 'Pyinmana' }),
  Object.freeze({ code: '023', name_en: 'Tatkon Township Hospital (100 Bedded)', township: 'Tatkon' }),
  Object.freeze({ code: '024', name_en: 'Shwe Myo Station Hospital (16 Bedded)', township: 'Tatkon' }),
  Object.freeze({ code: '025', name_en: 'Shwe Myo Station Health Unit', township: 'Tatkon' }),
  Object.freeze({ code: '026', name_en: 'Aung Myay Yeik Thar SRHC', township: 'Tatkon' }),
  Object.freeze({ code: '027', name_en: 'Kin Thar SRHC', township: 'Tatkon' }),
  Object.freeze({ code: '028', name_en: 'Nwe Yit SRHC', township: 'Tatkon' }),
  Object.freeze({ code: '029', name_en: 'Shauk Kone SRHC', township: 'Tatkon' }),
  Object.freeze({ code: '030', name_en: 'Sin Thay SRHC', township: 'Tatkon' }),
  Object.freeze({ code: '031', name_en: 'Htan Taw Gyi SRHC', township: 'Tatkon' }),
  Object.freeze({ code: '032', name_en: 'MCH (Tatkon)', township: 'Tatkon' }),
  Object.freeze({ code: '033', name_en: 'Taung Poet Thar RHC', township: 'Tatkon' }),
  Object.freeze({ code: '034', name_en: 'Tha Pyay Kone SRHC', township: 'Tatkon' }),
  Object.freeze({ code: '035', name_en: 'Htone Bo SRHC', township: 'Tatkon' }),
  Object.freeze({ code: '036', name_en: 'Yway Su SRHC', township: 'Tatkon' }),
  Object.freeze({ code: '037', name_en: 'Chin Su SRHC', township: 'Tatkon' }),
  Object.freeze({ code: '038', name_en: 'Kyaung Kone SRHC', township: 'Tatkon' }),
  Object.freeze({ code: '039', name_en: 'Aingt Kyei RHC', township: 'Tatkon' }),
  Object.freeze({ code: '040', name_en: 'Myet Ye SRHC', township: 'Tatkon' }),
  Object.freeze({ code: '041', name_en: 'Kyee Inn SRHC', township: 'Tatkon' }),
  Object.freeze({ code: '042', name_en: 'Thar Yar Aye SRHC', township: 'Tatkon' }),
  Object.freeze({ code: '043', name_en: 'Than Pu Yar Kone SRHC', township: 'Tatkon' })
])

const normalize = (value) => String(value || '').trim().toLowerCase().replace(/\s+/g, ' ')

const resolveFacilityCode = (value) => {
  const text = String(value || '').trim()
  if (!text) return ''
  const exactCode = FACILITIES.find((facility) => facility.code === text)
  if (exactCode) return exactCode.code
  const lowered = normalize(text)
  const exactName = FACILITIES.filter((facility) => normalize(facility.name_en) === lowered)
  if (exactName.length === 1) return exactName[0].code
  const partial = FACILITIES.filter((facility) => normalize(facility.name_en).includes(lowered))
  if (partial.length === 1) return partial[0].code
  return ''
}

const facilityName = (code) => {
  const facility = FACILITIES.find((item) => item.code === String(code || ''))
  return facility ? facility.name_en : ''
}

module.exports = {
  FACILITIES,
  resolveFacilityCode,
  facilityName
}
