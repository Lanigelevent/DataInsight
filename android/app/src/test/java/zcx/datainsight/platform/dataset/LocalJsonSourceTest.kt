package zcx.datainsight.platform.dataset

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class LocalJsonSourceTest {
    @Test
    fun `数组条目切片保留源码顺序与原文标点`() {
        val src = """ [ "东店", {"b":[1,2],"a":"x"}, true, null, 12.5 ] """
        assertEquals(
            listOf(
                "\"东店\"",
                "{\"b\":[1,2],\"a\":\"x\"}",
                "true",
                "null",
                "12.5",
            ),
            LocalJsonSource.itemSlices(src),
        )
        assertEquals(emptyList<String>(), LocalJsonSource.itemSlices("不是数组"))
        assertEquals(emptyList<String>(), LocalJsonSource.itemSlices(""))
        assertEquals(listOf("\"ok\""), LocalJsonSource.itemSlices("[\"ok\", \"unclosed"))
    }

    @Test
    fun `对象自有键按源码序且嵌套键不混入重复键保留首位`() {
        val src = """{"z":1,"a":{"inner":2},"z":3,"b":"str"}"""
        assertEquals(listOf("z", "a", "b"), LocalJsonSource.objectKeys(src))
        assertEquals(listOf("only"), LocalJsonSource.objectKeys("{ \"only\" : [1, {\"x\":2}] }"))
        assertEquals(emptyList<String>(), LocalJsonSource.objectKeys("[]"))
        assertEquals(listOf("broken"), LocalJsonSource.objectKeys("{\"broken\""))
    }

    @Test
    fun `键名支持 JSON 转义与码点且不把嵌套内容当键`() {
        val src = """{"a\u0041":1,"quote\"key":2,"line\nkey":3,"中文":4,"inner":{"nope":5}}"""
        assertEquals(listOf("aA", "quote\"key", "line\nkey", "中文", "inner"), LocalJsonSource.objectKeys(src))
    }

    @Test
    fun `成员切片返回原值切片并能跳过前序成员`() {
        val src = """{"meta":{"x":1},"records":[{"a":"}"},{"b":2}],"tail":null}"""
        assertEquals("[{\"a\":\"}\"},{\"b\":2}]", LocalJsonSource.memberSlice(src, "records"))
        assertEquals("{\"x\":1}", LocalJsonSource.memberSlice(src, "meta"))
        assertNull(LocalJsonSource.memberSlice(src, "missing"))
        assertNull(LocalJsonSource.memberSlice("[]", "records"))
        assertNull(LocalJsonSource.memberSlice("{\"records\" [1]}", "records"))
        assertNull(LocalJsonSource.memberSlice("{\"records\":[1,2", "records"))
    }

    @Test
    fun `成员切片容忍冒号后的空白但保留原始切片文本`() {
        val src = """{ "records" : [ 1, 2 ] }"""
        val slice = LocalJsonSource.memberSlice(src, "records")
        assertEquals("[ 1, 2 ]", slice?.trim())
        assertNull(LocalJsonSource.memberSlice("{\"records\":}", "records"))
    }
}
