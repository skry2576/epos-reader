// Short topic tags for offline discovery. These contain no editions or links.
// The catalogue, not this table, determines whether a file is available.
export const topics={
 'fl-55252':'зона зону зоны отчуждения чернобыль аномалии артефакты припять сталкеры сталкеров',
 'fl-138065':'греческие боги полубоги олимп полукровки посейдон',
 'fl-4350':'московское метро подземка постапокалипсис артем тоннели ядерная война',
 'fl-3650':'хогвартс школа магии волшебники мальчик волшебник гермиона рон',
 'fl-2959':'геральт ривия цири йеннифэр охотник чудовища',
 'fl-1693':'хоббит фродо кольцо кольца мордор средиземье гэндальф',
 'fl-4324':'планета пустыня арракис пряность атрейдес',
 'fl-11140':'аслан лев шкаф колдунья нарния',
 'fl-214574':'панем китнисс арена дистрикты',
 'fl-200765':'артаньян атос портос арамис',
 'fl-4133':'вестерос старки ланнистеры драконы игра престолов',
 'fl-602239':'трисолярис трисоляне инопланетяне китайская фантастика',
 'fl-39350':'лондон сыщик детектив ватсон доктор уотсон бейкер стрит'
}

// Additional names are indexed like the aliases received from catalogues.
export const writerAliases={
 // Credits on different editions of the same works.
 // https://fantlab.ru/edition18643 and https://fantlab.ru/edition439162
 'Василий Мельник':['Василий Орехов'],
 'Игорь Пронин':['Алексей Степанов']
}
export const writerLabel=author=>writerAliases[author]?.length?author+' ('+writerAliases[author][0].split(' ').at(-1)+')':author
