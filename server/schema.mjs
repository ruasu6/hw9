const str = {type: 'string'};
const arr = items => ({type:'array', items});
const object = properties => ({type:'object', properties, required:Object.keys(properties), additionalProperties:false});
export const draftSchema = object({
  title:str, tags:arr(str), translation:str, whyWrong:str, explanation:str,
  optionNotes:arr(str), takeaway:str, examples:arr(object({ja:str, zh:str})),
  practice:object({question:str, options:arr(str), correctAnswer:{type:'integer'}, explanation:str})
});
export const recognitionSchema = object({question:str, options:arr(str), uncertainties:arr(str)});
