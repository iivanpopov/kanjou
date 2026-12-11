import fs from 'node:fs'

const commitMsgPath = process.argv[2]
if (!commitMsgPath) process.exit(0)

const currentMessage = fs.readFileSync(commitMsgPath, 'utf8')
const newMessage = `🦩 ${currentMessage}`

fs.writeFileSync(commitMsgPath, newMessage)
